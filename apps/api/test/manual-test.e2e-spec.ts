/**
 * e2e виправлень після ручного тестування на macOS (13.11.2026): критичні стани і межа 0.7 у ризику, сортування за
 * балом усередині групи, пояснення ризику, «Не згоден» прибирає стан із чернетки висновку, лічильники з пошуком,
 * статус для лаборанта, подія SSE з критичними станами для сигналу.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';

import { ANALYSIS_PRIORITY, AnalysisQueue } from '../src/analysis/analysis.queue';
import { AppModule } from '../src/app.module';
import { type StudyEvent, EventsService } from '../src/events/events.service';
import { configureApp } from '../src/main';
import { OrthancPoller } from '../src/orthanc/orthanc.poller';
import { PrismaService } from '../src/prisma/prisma.service';
import { type Client, ensureUser, loginAs } from './auth-helpers';
import { resetTables } from './db';
import { testEnv } from './env';
import { FakeInference, FakeOrthanc } from './mocks';

const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/15';

let orthanc: FakeOrthanc;
let inference: FakeInference;
let app: INestApplication;
let doc: Client;
let tech: Client;
const events: StudyEvent[] = [];
/** Сценарій мок-моделі -> id дослідження. */
const S: Record<string, string> = {};

const prisma = () => app.get(PrismaService);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = (c: Client, p: string) => request(app.getHttpServer()).get(p).set('Cookie', c.cookie);
const send = (c: Client, m: 'post' | 'put', p: string, body?: object) =>
  request(app.getHttpServer())[m](p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).send(body);

async function settled() {
  const end = Date.now() + 20_000;
  for (;;) {
    const rows = await prisma().study.findMany({ select: { status: true } });
    if (rows.length && rows.every((r) => r.status !== 'received' && r.status !== 'analyzing')) return;
    if (Date.now() > end) throw new Error('аналіз не завершився');
    await sleep(100);
  }
}

beforeAll(async () => {
  const { appUrl } = testEnv();
  orthanc = await new FakeOrthanc(`Basic ${Buffer.from('e2e:orthanc-secret').toString('base64')}`).start();
  inference = await new FakeInference().start();
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  redis.disconnect();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: appUrl,
    REDIS_URL,
    QUEUE_PREFIX: 'mediscan-e2e-mt',
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'e2e',
    ORTHANC_PASSWORD: 'orthanc-secret',
    INFERENCE_URL: inference.url,
    PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
    ORTHANC_POLL_ENABLED: 'false',
    ANALYSIS_BACKOFF_MS: '50',
    RESULTS_TO_PACS: 'off',
  });
  await resetTables(
    'TRUNCATE uploads, pacs_exports, review_verdicts, reviews, analyses, studies, patients, orthanc_cursor, app_settings RESTART IDENTITY CASCADE; ALTER SEQUENCE patient_code_seq RESTART WITH 1',
  );
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  app
    .get(EventsService)
    .events()
    .subscribe((e) => events.push(e));
  await ensureUser(app, 'mt-doc', ['doctor']);
  await ensureUser(app, 'mt-tech', ['technician']);
  [doc, tech] = await Promise.all(['mt-doc', 'mt-tech'].map((l) => loginAs(app, l)));
  // по черзі, щоб номери й час надходження були передбачувані: high (старіший, бал 0.80) раніше за high2 (бал 0.95)
  for (const sc of ['high', 'high2', 'critpossible', 'deferlikely', 'low']) {
    const { uid } = orthanc.addStudy({ patientId: `MT-${sc}`, scenario: sc });
    await app.get(OrthancPoller).pollOnce();
    await settled();
    S[sc] = (await prisma().study.findUniqueOrThrow({ where: { studyInstanceUid: uid } })).id;
    await sleep(20);
  }
}, 90_000);

afterAll(async () => {
  await app?.close();
  orthanc?.server.close();
  inference?.server.close();
});

describe('ризик: критичні стани і межа 0.7', () => {
  it('критичний стан «ймовірно» — першочергово; «можливо» — не відкладається; некритичне 0.6 — переглянути', async () => {
    const risk = async (sc: string) => (await get(doc, `/api/studies/${S[sc]}`).expect(200)).body;
    const h = await risk('high');
    expect(h.risk).toBe('high');
    expect(h.riskReason).toBe('Першочергово — критичний стан «ймовірно»: плевральний випіт.');
    const c = await risk('critpossible');
    expect(c.triage.decision).toBe('deferrable');
    expect(c.risk).toBe('mid');
    expect(c.riskReason).toContain('критичний стан «можливо»: набряк легень');
    const f = await risk('deferlikely');
    expect(f.risk).toBe('mid');
    expect(f.riskReason).toContain('«ймовірно», але некритичне і нижче 70 %: перелом (60 %)');
    expect((await risk('low')).risk).toBe('low');
  });

  it('усередині групи — за балом (спадання), а не лише за часом', async () => {
    const list = (await get(doc, '/api/studies?risk=high').expect(200)).body;
    expect(list.items.map((i: { id: string }) => i.id)).toEqual([S.high2, S.high]);
    expect(list.items.map((i: { triage: { score: number } }) => i.triage.score)).toEqual([0.95, 0.8]);
  });

  it('подія SSE study.analyzed несе критичні стани лише для «першочергово» з критичним «ймовірно»', () => {
    const analyzed = (id: string) => events.find((e) => e.type === 'study.analyzed' && e.studyId === id);
    expect(analyzed(S.high)?.critical).toEqual(['Плевральний випіт']);
    expect(analyzed(S.critpossible)?.critical).toBeNull();
    expect(analyzed(S.low)?.critical).toBeNull();
  });

  it('лаборант у потоці подій не отримує ні ризику, ні критичних станів', () => {
    const out: unknown[] = [];
    const sub = app
      .get(EventsService)
      .stream(false)
      .subscribe((m) => out.push(m.data));
    app.get(EventsService).emit({
      type: 'study.analyzed',
      studyId: 'x',
      number: 1,
      status: 'done',
      risk: 'high',
      critical: ['Пневмоторакс'],
    });
    sub.unsubscribe();
    expect(out).toContainEqual(expect.objectContaining({ studyId: 'x', risk: null, critical: null }));
  });
});

describe('«Не згоден» і чернетка висновку', () => {
  it('стан з «Не згоден» зникає з чернетки; підтвердження без правок зберігає саме її', async () => {
    const id = S.high;
    await send(doc, 'post', `/api/studies/${id}/lock`, { mode: 'open' }).expect(200);
    const before = (await get(doc, `/api/studies/${id}/review`).expect(200)).body;
    expect(before.conclusionTemplate).toContain('плевральний випіт');
    const r = (
      await send(doc, 'put', `/api/studies/${id}/review`, {
        verdicts: [{ classId: 9, verdict: 'disagree' }],
      }).expect(200)
    ).body;
    expect(r.conclusion).toBeNull();
    expect(r.conclusionTemplate).not.toContain('плевральний випіт');
    await send(doc, 'post', `/api/studies/${id}/review/confirm`, {}).expect(200);
    const saved = await prisma().review.findUniqueOrThrow({ where: { studyId: id } });
    expect(saved.conclusion).toBe(r.conclusionTemplate);
    expect(saved.conclusion).not.toContain('плевральний випіт');
  });

  it('текст, відредагований вручну, «Не згоден» не змінює', async () => {
    const id = S.high2;
    await send(doc, 'post', `/api/studies/${id}/lock`, { mode: 'open' }).expect(200);
    await send(doc, 'put', `/api/studies/${id}/review`, {
      conclusion: 'Плевральний випіт справа (лікар).',
    }).expect(200);
    const r = (
      await send(doc, 'put', `/api/studies/${id}/review`, {
        verdicts: [{ classId: 9, verdict: 'disagree' }],
      }).expect(200)
    ).body;
    expect(r.conclusion).toBe('Плевральний випіт справа (лікар).');
  });
});

describe('дрібне', () => {
  it('лічильники вкладок і ризику враховують пошук', async () => {
    const all = (await get(doc, '/api/studies').expect(200)).body;
    expect(all.counts.main).toBe(5);
    const one = (await get(doc, `/api/studies?search=${encodeURIComponent('№0003')}`).expect(200)).body;
    expect(one.total).toBe(1);
    expect(one.counts).toEqual({ main: 1, unreliable: 0, byRisk: { high: 0, mid: 1, low: 0 } });
    const none = (await get(doc, '/api/studies?search=abc').expect(200)).body;
    expect(none.counts).toEqual({ main: 0, unreliable: 0, byRisk: { high: 0, mid: 0, low: 0 } });
    expect((await get(tech, '/api/studies?search=3').expect(200)).body.counts.byRisk).toBeNull();
  });

  it('лаборант бачить «Проаналізовано», а не «Новий»', async () => {
    const list = (await get(tech, `/api/studies?search=${encodeURIComponent('№0005')}`).expect(200)).body;
    expect(list.items[0].statusLabel).toBe('Проаналізовано');
    const doctorView = (await get(doc, `/api/studies?search=${encodeURIComponent('№0005')}`).expect(200))
      .body;
    expect(doctorView.items[0].statusLabel).toBe('Новий');
  });
});

describe('п. 3: ручне завантаження не чекає черги знімків з апарата', () => {
  it('JPEG — у черзі одразу (без StableStudy) і аналізується раніше за знімки з апарата, що вже чекають', async () => {
    // пауза всієї черги: воркер не бере жодної задачі, поки черга не відновиться
    const queue = app.get(AnalysisQueue).queue;
    await queue.pause();
    try {
      // пачка з апарата: 3 дослідження в черзі, воркер стоїть
      const device: string[] = [];
      for (let i = 0; i < 3; i++) {
        const { uid } = orthanc.addStudy({ patientId: `MT-BURST-${i}`, scenario: 'low' });
        device.push(uid);
      }
      await app.get(OrthancPoller).pollOnce();
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('SCN:low:END')]);
      const up = await request(app.getHttpServer())
        .post('/api/uploads')
        .set('Cookie', tech.cookie)
        .set('X-CSRF-Token', tech.csrf)
        .attach('files', jpeg, 'f.jpg')
        .expect(201);
      const uploadId = up.body.items[0].upload.id as string;
      // без pollOnce: дослідження вже створено й поставлено в чергу самим завантаженням
      const u = await prisma().upload.findUniqueOrThrow({ where: { id: uploadId } });
      expect(u.studyId).not.toBeNull();
      const job = await queue.getJob(u.studyId!);
      expect(job?.opts.priority).toBe(ANALYSIS_PRIORITY.upload);
      const deviceStudies = await prisma().study.findMany({ where: { studyInstanceUid: { in: device } } });
      for (const s of deviceStudies)
        expect((await queue.getJob(s.id))?.opts.priority).toBe(ANALYSIS_PRIORITY.device);
      await queue.resume();
      await settled();
      const order = await prisma().analysis.findMany({
        where: { studyId: { in: [u.studyId!, ...deviceStudies.map((s) => s.id)] } },
        orderBy: { createdAt: 'asc' },
        select: { studyId: true },
      });
      expect(order[0].studyId).toBe(u.studyId);
    } finally {
      await queue.resume();
    }
  });
});
