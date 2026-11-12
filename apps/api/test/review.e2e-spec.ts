/**
 * e2e: рецензія лікаря («В роботі», перехоплення, 409, скасування з причиною), робочий список (статуси, «сховати
 * переглянуті», медіана), PDF. PostgreSQL і Redis — справжні; Orthanc і модель — моки.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { EventsService, type StudyEvent } from '../src/events/events.service';
import { configureApp } from '../src/main';
import { OrthancPoller } from '../src/orthanc/orthanc.poller';
import { PrismaService } from '../src/prisma/prisma.service';
import { type Client, ensureUser, loginAs } from './auth-helpers';
import { resetTables } from './db';
import { SUMMARY_NOTE_UK } from '../src/summary/summary';
import { testEnv } from './env';
import { FakeInference, FakeOrthanc } from './mocks';

const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/15';

let orthanc: FakeOrthanc;
let inference: FakeInference;
let app: INestApplication;
const events: StudyEvent[] = [];

async function startApp(env: Record<string, string> = {}): Promise<INestApplication> {
  Object.assign(process.env, env);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const a = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(a);
  await a.listen(0, '127.0.0.1');
  a.get(EventsService)
    .events()
    .subscribe((e) => events.push(e));
  return a;
}

const prisma = () => app.get(PrismaService);

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 20_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (ok(v)) return v;
    if (Date.now() > end) throw new Error(`waitFor: таймаут, ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function addAndAnalyze(patientId: string, scenario: string): Promise<string> {
  const { uid } = orthanc.addStudy({ patientId, scenario, date: '20261111', time: '101500', view: 'AP' });
  await app.get(OrthancPoller).pollOnce();
  const st = await waitFor(
    () => prisma().study.findUnique({ where: { studyInstanceUid: uid } }),
    (s) => Boolean(s && !['received', 'analyzing'].includes(s.status)),
  );
  return st!.id;
}

/** Текст PDF (шрифт вбудовано з ToUnicode — текст можна витягти так само, як це зробить пошук у переглядачі). */
async function pdfText(buf: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

let doc1: Client;
let doc2: Client;
let admDoc: Client;
let tech: Client;
let high: string;
let unrel: string;
let failed: string;

const api = (c: Client) => ({
  get: (p: string) => request(app.getHttpServer()).get(p).set('Cookie', c.cookie),
  post: (p: string, body?: object) =>
    request(app.getHttpServer()).post(p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).send(body),
  put: (p: string, body?: object) =>
    request(app.getHttpServer()).put(p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).send(body),
  del: (p: string) =>
    request(app.getHttpServer()).delete(p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf),
});

const audit = (action: string, objectId?: string) =>
  prisma().auditLog.findMany({
    where: { action: action as never, ...(objectId ? { objectId } : {}) },
    orderBy: { id: 'asc' },
  });

beforeAll(async () => {
  const { appUrl } = testEnv();
  orthanc = await new FakeOrthanc(`Basic ${Buffer.from('e2e:orthanc-secret').toString('base64')}`).start();
  inference = await new FakeInference().start();
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  redis.disconnect();
  app = await startApp({
    NODE_ENV: 'test',
    DATABASE_URL: appUrl,
    REDIS_URL,
    QUEUE_PREFIX: 'mediscan-e2e-review',
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'e2e',
    ORTHANC_PASSWORD: 'orthanc-secret',
    INFERENCE_URL: inference.url,
    PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
    ORTHANC_POLL_ENABLED: 'false',
    ANALYSIS_BACKOFF_MS: '50',
    SESSION_IDLE_MIN: '30',
    SESSION_ABSOLUTE_HOURS: '12',
    FACILITY_NAME: 'Тестова лікарня, ВІТ',
    PDF_PATIENT_DETAILS: 'false',
  });
  await resetTables(
    'TRUNCATE review_verdicts, reviews, analyses, studies, patients, orthanc_cursor RESTART IDENTITY CASCADE; ALTER SEQUENCE patient_code_seq RESTART WITH 1',
  );
  await ensureUser(app, 'doc1', ['doctor']);
  await ensureUser(app, 'doc2', ['doctor']);
  await ensureUser(app, 'admdoc', ['admin', 'doctor']);
  await ensureUser(app, 'tech1', ['technician']);
  [doc1, doc2, admDoc, tech] = await Promise.all(
    ['doc1', 'doc2', 'admdoc', 'tech1'].map((l) => loginAs(app, l)),
  );
  high = await addAndAnalyze('PATIENT-R1', 'high');
  unrel = await addAndAnalyze('PATIENT-R2', 'unreliable');
  failed = await addAndAnalyze('PATIENT-R3', 'bad');
});

afterAll(async () => {
  await app?.close();
  orthanc?.server.close();
  inference?.server.close();
});

describe('«В роботі»', () => {
  it('лікар відкрив картку -> «В роботі · логін» у списку і картці; study_opened у журналі', async () => {
    const st = (await api(doc1).post(`/api/studies/${high}/lock`, { mode: 'open' }).expect(200)).body;
    expect(st.lock).toMatchObject({ login: 'doc1', mine: true });
    expect(st.editable).toBe(true);
    expect(st.conclusionTemplate).toContain('Ймовірні ознаки');
    const row = (await api(doc2).get('/api/studies').expect(200)).body.items.find(
      (s: { id: string }) => s.id === high,
    );
    expect(row.statusLabel).toBe('В роботі · doc1');
    expect(row.lock.login).toBe('doc1');
    expect((await audit('study_opened', high)).map((r) => r.login)).toEqual(['doc1']);
    expect(events.some((e) => e.type === 'study.updated' && e.studyId === high)).toBe(true);
  });

  it('інший лікар бачить блокування, не може редагувати, але може взяти на себе', async () => {
    const st = (await api(doc2).post(`/api/studies/${high}/lock`, { mode: 'open' }).expect(200)).body;
    expect(st.lock).toMatchObject({ login: 'doc1', mine: false });
    expect(st.editable).toBe(false);
    expect(st.readOnlyReason).toBe('Дослідження в роботі в лікаря doc1');
    const card = (await api(doc2).get(`/api/studies/${high}`).expect(200)).body;
    expect(card.review.lock.login).toBe('doc1');

    const blocked = await api(doc2).put(`/api/studies/${high}/review`, { conclusion: 'x' }).expect(409);
    expect(blocked.body.message).toMatch(/в роботі в лікаря doc1/);

    const taken = (await api(doc2).post(`/api/studies/${high}/lock`, { mode: 'takeover' }).expect(200)).body;
    expect(taken.lock).toMatchObject({ login: 'doc2', mine: true });
    const t = (await audit('study_taken_over', high)).at(-1)!;
    expect(t.login).toBe('doc2');
    expect(t.details).toMatchObject({ from: 'doc1' });

    // doc1 ще має відкриту картку: продовження не відбирає дослідження назад
    const renew = (await api(doc1).post(`/api/studies/${high}/lock`, { mode: 'renew' }).expect(200)).body;
    expect(renew.lock.login).toBe('doc2');
    expect(renew.editable).toBe(false);
    await api(doc1).put(`/api/studies/${high}/review`, { conclusion: 'x' }).expect(409);
  });

  it('прострочене блокування не заважає; закриття картки звільняє своє', async () => {
    await prisma().review.update({
      where: { studyId: high },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    const row = (await api(doc1).get('/api/studies').expect(200)).body.items.find(
      (s: { id: string }) => s.id === high,
    );
    expect(row.lock).toBeNull();
    expect(row.statusLabel).toBe('Новий');
    await api(doc2).post(`/api/studies/${high}/lock`, { mode: 'open' }).expect(200);
    await api(doc1).del(`/api/studies/${high}/lock`).expect(204); // чуже — не звільняє
    expect((await api(doc1).get(`/api/studies/${high}/review`)).body.lock.login).toBe('doc2');
    await api(doc2).del(`/api/studies/${high}/lock`).expect(204);
    expect((await api(doc1).get(`/api/studies/${high}/review`)).body.lock).toBeNull();
  });
});

describe('чернетка', () => {
  it('оцінки й висновок зберігаються; коментар — лише до «не згоден»; валідація', async () => {
    const st = (
      await api(doc2)
        .put(`/api/studies/${high}/review`, {
          verdicts: [
            { classId: 9, verdict: 'agree', comment: 'ігнорується' },
            { classId: 12, verdict: 'disagree', comment: '  Це складка шкіри  ' },
            { classId: 0, verdict: null },
          ],
          conclusion: 'Плевральний випіт ліворуч. Пневмоторакс не підтверджую.',
        })
        .expect(200)
    ).body;
    expect(st.verdicts).toEqual([
      { classId: 9, className: 'Pleural Effusion', verdict: 'agree', comment: null },
      { classId: 12, className: 'Pneumothorax', verdict: 'disagree', comment: 'Це складка шкіри' },
    ]);
    expect(st.conclusion).toBe('Плевральний випіт ліворуч. Пневмоторакс не підтверджую.');
    expect(st.updated.login).toBe('doc2');
    expect(st.lock.login).toBe('doc2'); // збереження бере «В роботі»

    await api(doc2)
      .put(`/api/studies/${high}/review`, { verdicts: [{ classId: 20, verdict: 'agree' }] })
      .expect(400);
    await api(doc2)
      .put(`/api/studies/${high}/review`, {
        verdicts: [
          { classId: 1, verdict: 'agree' },
          { classId: 1, verdict: 'disagree' },
        ],
      })
      .expect(400);
    await api(doc2)
      .put(`/api/studies/${high}/review`, { verdicts: [{ classId: 1, verdict: 'maybe' }] })
      .expect(400);
    await api(doc2)
      .put(`/api/studies/${high}/review`, { conclusion: 'x'.repeat(4001) })
      .expect(400);
    // часткове збереження: лише висновок — оцінки лишаються
    const st2 = (
      await api(doc2).put(`/api/studies/${high}/review`, { conclusion: 'Висновок v2' }).expect(200)
    ).body;
    expect(st2.verdicts).toHaveLength(2);
    // журнал — агреговано: кілька автозбережень -> один review_saved
    const saved = await audit('review_saved', high);
    expect(saved).toHaveLength(1);
    expect(saved[0].details).toMatchObject({ agree: 1, disagree: 1 });
  });

  it('технолог не бачить рецензії і не може її змінити', async () => {
    await api(tech).get(`/api/studies/${high}/review`).expect(403);
    await api(tech).put(`/api/studies/${high}/review`, { conclusion: 'x' }).expect(403);
    await api(tech).get(`/api/studies/${high}`).expect(403);
  });
});

describe('підтвердження', () => {
  it('«Підтвердити» -> «Переглянуто»; повторне іншим лікарем — 409 з поясненням; редагування закрите', async () => {
    const before = (await api(doc1).get('/api/studies/summary').expect(200)).body;
    const st = (
      await api(doc2)
        .post(`/api/studies/${high}/review/confirm`, { conclusion: 'Плевральний випіт ліворуч.' })
        .expect(200)
    ).body;
    expect(st.confirmed.login).toBe('doc2');
    expect(st.editable).toBe(false);
    expect(st.lock).toBeNull();
    expect(st.canUnconfirm).toBe(true);

    const again = await api(doc1).post(`/api/studies/${high}/review/confirm`, {}).expect(409);
    expect(again.body.message).toMatch(/^Висновок уже підтвердив doc2 о \d{2}:\d{2}\./);
    await api(doc2).put(`/api/studies/${high}/review`, { conclusion: 'інше' }).expect(409);

    const list = (await api(doc1).get('/api/studies').expect(200)).body.items as {
      id: string;
      statusLabel: string;
      reviewed: boolean;
      reviewedBy: string;
    }[];
    const row = list.find((s) => s.id === high)!;
    expect(row).toMatchObject({ statusLabel: 'Переглянуто', reviewed: true, reviewedBy: 'doc2' });
    expect(list.at(-1)!.id).toBe(high); // переглянуті — в кінці

    const after = (await api(doc1).get('/api/studies/summary').expect(200)).body;
    expect(after.byRisk.high).toBe(before.byRisk.high - 1); // «Першочергово» — лише непереглянуті
    expect(after.reviewed24h).toBe(1);
    expect(after.medianToReviewHighCount).toBe(1);
    expect(after.medianToReviewHighMin).toBeGreaterThanOrEqual(0);

    const hidden = (await api(doc1).get('/api/studies?hideReviewed=true').expect(200)).body.items;
    expect(hidden.some((s: { id: string }) => s.id === high)).toBe(false);

    const rec = (await audit('review_confirmed', high)).at(-1)!;
    expect(rec.login).toBe('doc2');
    expect(rec.details).toMatchObject({ agree: 1, disagree: 1, conclusionEdited: true, risk: 'high' });
    expect(
      events.some((e) => e.type === 'study.updated' && e.studyId === high && e.status === 'reviewed'),
    ).toBe(true);
  });

  it('скасування: лише автор протягом 24 год або адмін-лікар; причина обов’язкова', async () => {
    const other = await api(doc1)
      .post(`/api/studies/${high}/review/unconfirm`, { reason: 'Помилка в оцінці' })
      .expect(403);
    expect(other.body.message).toMatch(/лише лікар, який підтвердив \(doc2\)/);
    const noReason = await api(doc2)
      .post(`/api/studies/${high}/review/unconfirm`, { reason: ' ' })
      .expect(400);
    expect(String(noReason.body.message)).toMatch(/причину/);

    const st = (
      await api(doc2)
        .post(`/api/studies/${high}/review/unconfirm`, { reason: 'Додаю коментар до пневмотораксу' })
        .expect(200)
    ).body;
    expect(st.confirmed).toBeNull();
    expect(st.editable).toBe(true);
    expect(st.conclusion).toBe('Плевральний випіт ліворуч.'); // висновок і оцінки лишаються
    const study = await prisma().study.findUniqueOrThrow({ where: { id: high } });
    expect(study.status).toBe('done');
    expect(study.reviewedAt).toBeNull();
    const rec = (await audit('review_unconfirmed', high)).at(-1)!;
    expect(rec.details).toMatchObject({ reason: 'Додаю коментар до пневмотораксу', confirmedBy: 'doc2' });

    // понад 24 год: автор — 403, адмін-лікар — можна
    await api(doc2).post(`/api/studies/${high}/review/confirm`, {}).expect(200);
    await prisma().review.update({
      where: { studyId: high },
      data: { confirmedAt: new Date(Date.now() - 25 * 3_600_000) },
    });
    const late = await api(doc2)
      .post(`/api/studies/${high}/review/unconfirm`, { reason: 'Запізно, але треба' })
      .expect(403);
    expect(late.body.message).toMatch(/Минуло понад 24 год/);
    await api(admDoc)
      .post(`/api/studies/${high}/review/unconfirm`, { reason: 'Скасування адміністратором' })
      .expect(200);
    await api(doc2).post(`/api/studies/${high}/review/unconfirm`, { reason: 'вже скасовано' }).expect(409);
  });

  it('ненадійний знімок після підтвердження лишається в черзі «Ненадійні»', async () => {
    await api(doc1).post(`/api/studies/${unrel}/lock`, { mode: 'open' }).expect(200);
    await api(doc1)
      .post(`/api/studies/${unrel}/review/confirm`, { conclusion: 'Потрібен повторний знімок.' })
      .expect(200);
    const q = (await api(doc1).get('/api/studies?queue=unreliable').expect(200)).body.items;
    expect(q.map((s: { id: string; status: string }) => [s.id, s.status])).toEqual([[unrel, 'reviewed']]);
    const main = (await api(doc1).get('/api/studies').expect(200)).body.items;
    expect(main.some((s: { id: string }) => s.id === unrel)).toBe(false);
    await api(doc1)
      .post(`/api/studies/${unrel}/review/unconfirm`, { reason: 'Перевірка повернення' })
      .expect(200);
    expect((await prisma().study.findUniqueOrThrow({ where: { id: unrel } })).status).toBe('unreliable');
  });

  it('аналіз не вдався: перегляд без моделі — лише висновок; без висновку — 400', async () => {
    await api(doc1)
      .put(`/api/studies/${failed}/review`, { verdicts: [{ classId: 0, verdict: 'agree' }] })
      .expect(400);
    await api(doc1).post(`/api/studies/${failed}/review/confirm`, {}).expect(400);
    await api(doc1)
      .post(`/api/studies/${failed}/review/confirm`, { conclusion: 'Без патології.' })
      .expect(200);
    await api(doc1)
      .post(`/api/studies/${failed}/review/unconfirm`, { reason: 'Повернути статус' })
      .expect(200);
    expect((await prisma().study.findUniqueOrThrow({ where: { id: failed } })).status).toBe('failed');
  });
});

describe('PDF', () => {
  it('лише для підтвердженого і лише лікарю', async () => {
    const notYet = await api(doc1).get(`/api/studies/${high}/report.pdf`).expect(409);
    expect(notYet.body.message).toBe('PDF доступний лише для дослідження з підтвердженим висновком');
    // після скасування адміном «В роботі» в нього: doc1 бере дослідження на себе і підтверджує
    await api(doc1).post(`/api/studies/${high}/review/confirm`, {}).expect(409);
    await api(doc1).post(`/api/studies/${high}/lock`, { mode: 'takeover' }).expect(200);
    await api(doc1).post(`/api/studies/${high}/review/confirm`, {}).expect(200);
    await api(tech).get(`/api/studies/${high}/report.pdf`).expect(403);
  });

  it('генерується з кирилицею і потрібними даними; без PDF_PATIENT_DETAILS немає імені та ID пацієнта', async () => {
    const res = await api(doc1)
      .get(`/api/studies/${high}/report.pdf?heatmap=9`)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="mediscan-0001-[0-9a-f]{8}\.pdf"$/,
    );
    const body = res.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    const text = await pdfText(body);
    const reportId = res.headers['x-report-id'];
    for (const needle of [
      'Тестова лікарня, ВІТ',
      'П-0001',
      '№0001',
      'AP (передньо-задня)',
      'Ризик сортування',
      'Першочергово',
      'Плевральний випіт',
      'не згоден',
      'Це складка шкіри',
      'Плевральний випіт ліворуч.',
      'Підтвердив: doc1',
      'run_test · 01234567',
      reportId,
      'Теплова карта: плевральний випіт',
      'Не є медичним виробом. Остаточне рішення приймає лікар.',
    ]) {
      expect(text).toContain(needle);
    }
    expect(text).not.toMatch(/PATIENT-R|ANON|SIM-/);
    expect(body.toString('latin1')).not.toMatch(/PATIENT-R|ANON/);
    const rec = (await audit('pdf_exported', high)).at(-1)!;
    expect(rec.details).toMatchObject({ reportId, heatmapClass: 'Pleural Effusion', patientDetails: false });
    await api(doc1).get(`/api/studies/${high}/report.pdf?heatmap=99`).expect(400);
  });

  it('PDF_PATIENT_DETAILS=true: ім’я та ID з Orthanc у PDF, але не в БД і не в журналі', async () => {
    await app.close();
    app = await startApp({ PDF_PATIENT_DETAILS: 'true' });
    const c = await loginAs(app, 'doc1');
    const res = await request(app.getHttpServer())
      .get(`/api/studies/${high}/report.pdf`)
      .set('Cookie', c.cookie)
      .buffer(true)
      .parse(binary)
      .expect(200);
    const text = await pdfText(res.body as Buffer);
    expect(text).toContain('ANON TEST');
    expect(text).toContain('PATIENT-R1');
    const dump = JSON.stringify(
      await Promise.all([
        prisma().auditLog.findMany(),
        prisma().review.findMany(),
        prisma().patient.findMany(),
      ]),
      (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v),
    );
    expect(dump).not.toMatch(/PATIENT-R|ANON/);
    await app.close();
    app = await startApp({ PDF_PATIENT_DETAILS: 'false' });
  });

  it('шаблонний висновок без службового речення: у картці — окрема примітка, у PDF — лише колонтитул', async () => {
    const c = await loginAs(app, 'doc1');
    const id = await addAndAnalyze('PATIENT-R4', 'high');
    const d = (await api(c).get(`/api/studies/${id}`).expect(200)).body;
    expect(d.summaryNote).toBe(SUMMARY_NOTE_UK);
    expect(d.summaryUk).not.toContain('сформовано автоматично');
    await api(c).post(`/api/studies/${id}/lock`, { mode: 'open' }).expect(200);
    // підтвердження без змін: висновок лікаря = шаблон, лише змістовні речення
    const st = (await api(c).post(`/api/studies/${id}/review/confirm`, {}).expect(200)).body;
    expect(st.conclusion).toBe(d.summaryUk);
    expect(st.conclusion).not.toContain('сформовано автоматично');
    const res = await api(c).get(`/api/studies/${id}/report.pdf`).buffer(true).parse(binary).expect(200);
    const text = (await pdfText(res.body as Buffer)).replace(/\s+/g, ' ');
    // одна сторінка, тож речення трапляється рівно раз — у колонтитулі, після ID звіту
    expect(text.split(SUMMARY_NOTE_UK)).toHaveLength(2);
    expect(text.indexOf(SUMMARY_NOTE_UK)).toBeGreaterThan(text.indexOf('ID звіту'));
    expect(text).toContain('сторінка 1 з 1');
  });
});
