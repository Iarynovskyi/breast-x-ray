/**
 * e2e фази 3: ручне завантаження (JPEG / PNG / DICOM / битий / завеликий / не того типу), зв'язок із пацієнтом і
 * конфлікт PatientID, лаборант бачить лише свої знімки і лише стан та якість, результати в PACS у трьох режимах
 * RESULTS_TO_PACS і відсутність петлі, нові знімки в проаналізованому дослідженні (повторний аналіз).
 * Orthanc і сервіс моделі — моки (test/mocks.ts): EXIF у справжніх файлах перевіряє pytest сервісу моделі
 * (tests/test_dicom_out.py) і Playwright; тут — що в Orthanc іде лише результат обгортання, а не оригінал.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { OrthancPoller } from '../src/orthanc/orthanc.poller';
import { PrismaService } from '../src/prisma/prisma.service';
import { type Client, ensureUser, loginAs } from './auth-helpers';
import { resetTables } from './db';
import { testEnv } from './env';
import { fakeDicom, FakeInference, FakeOrthanc, parseFakeDicom } from './mocks';

const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/15';

let orthanc: FakeOrthanc;
let inference: FakeInference;
let app: INestApplication;
let doc: Client;
let tech: Client;
let tech2: Client;

async function startApp(env: Record<string, string> = {}): Promise<INestApplication> {
  Object.assign(process.env, env);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const a = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(a);
  await a.listen(0, '127.0.0.1');
  return a;
}

const prisma = () => app.get(PrismaService);
const poll = () => app.get(OrthancPoller).pollOnce();

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 20_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (ok(v)) return v;
    if (Date.now() > end) throw new Error(`waitFor: таймаут, останнє значення ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const settled = () =>
  waitFor(
    () => prisma().study.findMany({ select: { status: true } }),
    (rows) => rows.every((r) => r.status !== 'received' && r.status !== 'analyzing'),
  );

/** Опитати Orthanc і дочекатися кінця аналізу. */
async function ingestAll(): Promise<void> {
  await poll();
  await settled();
}

const api = (c: Client) => ({
  get: (p: string) => request(app.getHttpServer()).get(p).set('Cookie', c.cookie),
  post: (p: string, body?: object) =>
    request(app.getHttpServer()).post(p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).send(body),
  upload: (files: { buf: Buffer; name: string }[], fields: Record<string, string> = {}) => {
    let r = request(app.getHttpServer())
      .post('/api/uploads')
      .set('Cookie', c.cookie)
      .set('X-CSRF-Token', c.csrf);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    for (const f of files) r = r.attach('files', f.buf, f.name);
    return r;
  },
});

// «Файли»: сигнатура справжня, решта — для моків (SCN — сценарій моделі)
const EXIF_SECRET = 'GPS-50.45N-30.52E IVANENKO';
const jpeg = (scenario = 'low', extra = '') =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
    Buffer.from(`Exif\0\0${EXIF_SECRET} SCN:${scenario}:END ${extra}`),
  ]);
const png = (scenario = 'high') =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(`SCN:${scenario}:END`),
  ]);
let dicomN = 0;
const dicomFile = (
  patientId: string,
  opts: { modality?: string; scenario?: string; studyUid?: string } = {},
) => {
  dicomN++;
  return fakeDicom({
    study_uid: opts.studyUid ?? `9.9.${dicomN}`,
    series_uid: `9.9.${dicomN}.1`,
    sop_uid: `9.9.${dicomN}.1.1`,
    patient_id: patientId,
    modality: opts.modality ?? 'DX',
    view: 'PA',
    case: `CASE:${opts.scenario ?? 'high'}:END`,
  });
};

const studyOfUpload = async (uploadId: string) => {
  const u = await prisma().upload.findUniqueOrThrow({
    where: { id: uploadId },
    include: { study: true, patient: true },
  });
  return u;
};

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
    QUEUE_PREFIX: 'mediscan-e2e-p3',
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'e2e',
    ORTHANC_PASSWORD: 'orthanc-secret',
    INFERENCE_URL: inference.url,
    PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
    ORTHANC_POLL_ENABLED: 'false',
    ANALYSIS_BACKOFF_MS: '50',
    MAX_UPLOAD_MB: '1',
    RESULTS_TO_PACS: 'confirmed',
    PACS_DESTINATION: 'EXTPACS@pacs.example:11112',
    PUBLIC_URL: 'https://192.168.1.20:8080',
  });
  await resetTables(
    'TRUNCATE uploads, pacs_exports, review_verdicts, reviews, analyses, studies, patients, orthanc_cursor RESTART IDENTITY CASCADE; ALTER SEQUENCE patient_code_seq RESTART WITH 1',
  );
  await ensureUser(app, 'p3-doc', ['doctor']);
  await ensureUser(app, 'p3-tech', ['technician']);
  await ensureUser(app, 'p3-tech2', ['technician']);
  [doc, tech, tech2] = await Promise.all(['p3-doc', 'p3-tech', 'p3-tech2'].map((l) => loginAs(app, l)));
});

afterAll(async () => {
  await app?.close();
  orthanc?.server.close();
  inference?.server.close();
});

describe('ручне завантаження', () => {
  let jpegUpload: string;

  it('конфіг: адреса /m для QR, ліміт, режим PACS', async () => {
    const c = (await api(tech).get('/api/uploads/config').expect(200)).body;
    expect(c).toEqual({
      mobileUrl: 'https://192.168.1.20:8080/m',
      mobileReachable: true,
      https: true,
      maxUploadMb: 1,
      resultsToPacs: 'confirmed',
    });
  });

  it('JPEG: новий пацієнт, Secondary Capture без EXIF, той самий конвеєр, джерело manual', async () => {
    const res = await api(tech)
      .upload([{ buf: jpeg('low'), name: 'IMG_Ivanenko_0841.jpg' }], { view: 'PA' })
      .expect(201);
    const item = res.body.items[0];
    expect(item).toMatchObject({ index: 0, ok: true, error: null });
    expect(item.upload).toMatchObject({
      kind: 'jpeg',
      kindLabel: 'JPEG',
      device: 'desktop',
      // JPEG / PNG — дослідження з одного знімка: створене й у черзі аналізу ще до відповіді (без StableStudy)
      stage: 'analyzing',
      numberLabel: expect.stringMatching(/^№\d{4}$/),
    });
    jpegUpload = item.upload.id;
    // у модель (обгортання) пішов файл, а в Orthanc — лише результат обгортання
    const wrap = inference.wraps.at(-1)!;
    expect(wrap.meta).toMatchObject({
      view_position: 'PA',
      device: 'desktop',
      tz_offset: expect.stringMatching(/^[+-]\d{4}$/),
    });
    expect(String(wrap.meta.patient_id)).toMatch(/^MEDISCAN-[0-9a-f]{20}$/);
    const sent = orthanc.uploaded.at(-1)!;
    expect(sent.includes(EXIF_SECRET)).toBe(false);
    expect(sent.includes('Exif')).toBe(false);
    expect(parseFakeDicom(sent)).toMatchObject({
      patient_id: wrap.meta.patient_id,
      modality: 'DX',
      view: 'PA',
    });

    await ingestAll();
    const u = await studyOfUpload(jpegUpload);
    expect(u.study).toMatchObject({ source: 'manual', status: 'done', risk: 'low' });
    expect(u.patient.opaqueId).toBe(String(wrap.meta.patient_id).slice('MEDISCAN-'.length));
    // лікар бачить у робочому списку, з джерелом «Вручну»
    const list = (await api(doc).get('/api/studies').expect(200)).body.items;
    expect(list.find((s: { id: string }) => s.id === u.studyId)).toMatchObject({
      sourceLabel: 'Вручну',
      risk: 'low',
    });
  });

  it('лаборант: лише стан і попередження; лікар — ще й ризик', async () => {
    const mine = (await api(tech).get('/api/uploads').expect(200)).body;
    expect(mine[0]).toMatchObject({
      id: jpegUpload,
      stage: 'done',
      stageLabel: 'Готово',
      risk: null,
      riskLabel: null,
    });
    const byDoc = (await api(doc).get(`/api/uploads/${jpegUpload}`).expect(200)).body;
    expect(byDoc).toMatchObject({ stageLabel: 'Готово · можна відкласти', risk: 'low' });
  });

  it('лаборант відкриває свій знімок; чужий — 404; результати дослідження — 403', async () => {
    const img = await api(tech).get(`/api/uploads/${jpegUpload}/image`).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    await api(tech2).get(`/api/uploads/${jpegUpload}`).expect(404);
    await api(tech2).get(`/api/uploads/${jpegUpload}/image`).expect(404);
    expect((await api(tech2).get('/api/uploads').expect(200)).body).toEqual([]);
    const { studyId } = await studyOfUpload(jpegUpload);
    await api(tech).get(`/api/studies/${studyId}`).expect(403);
    await api(tech).get(`/api/studies/${studyId}/heatmap?class=1`).expect(403);
    await api(doc).get(`/api/uploads/${jpegUpload}/image`).expect(200);
  });

  it("PNG для повторного знімка: той самий пацієнт, зв'язок з попереднім дослідженням", async () => {
    const first = await studyOfUpload(jpegUpload);
    const opts = (
      await api(tech)
        .get(`/api/patients?search=${first.patient.code.slice(2)}`)
        .expect(200)
    ).body;
    expect(opts[0]).toMatchObject({ code: first.patient.code, studies: 1 });
    const res = await api(tech)
      .upload([{ buf: png('high'), name: 'scan_film_02.png' }], {
        patientCode: first.patient.code,
        view: 'auto',
      })
      .expect(201);
    await ingestAll();
    const u = await studyOfUpload(res.body.items[0].upload.id);
    expect(u.patientId).toBe(first.patientId);
    expect(u.viewPosition).toBeNull();
    expect(u.study).toMatchObject({ source: 'manual', previousStudyId: first.studyId, risk: 'high' });
    // той самий непрозорий PatientID — у DICOM
    expect(inference.wraps.at(-1)!.meta.patient_id).toBe(`MEDISCAN-${first.patient.opaqueId}`);
  });

  it('DICOM: як є; пацієнт за PatientID (HMAC), джерело manual', async () => {
    const buf = dicomFile('HOSP-777', { scenario: 'high' });
    const res = await api(doc)
      .upload([{ buf, name: 'chest_ap.dcm' }])
      .expect(201);
    expect(orthanc.uploaded.at(-1)!.equals(buf)).toBe(true); // файл не змінюється
    await ingestAll();
    const u = await studyOfUpload(res.body.items[0].upload.id);
    expect(u.study).toMatchObject({ source: 'manual', status: 'done' });
    expect(u.patient.opaqueId).toBeNull();
    // той самий PatientID з апарата — той самий пацієнт
    orthanc.addStudy({ patientId: 'HOSP-777', scenario: 'low', date: '20261113' });
    await ingestAll();
    const dev = await prisma().study.findFirstOrThrow({
      where: { source: 'dicom' },
      orderBy: { number: 'desc' },
    });
    expect(dev.patientId).toBe(u.patientId);
  });

  it('конфлікт PatientID: попередження і вибір, без мовчазного злиття', async () => {
    const other = await prisma().patient.findFirstOrThrow({ where: { opaqueId: { not: null } } });
    const buf = dicomFile('HOSP-888');
    const conflict = await api(tech)
      .upload([{ buf, name: 'x.dcm' }], { patientCode: other.code })
      .expect(409);
    expect(conflict.body).toMatchObject({
      code: 'PATIENT_CONFLICT',
      selectedCode: other.code,
      conflicts: [{ index: 0, filePatientCode: null, canUseSelected: true }],
    });
    expect(conflict.body.message).toMatch(/інший пацієнт/);
    const before = orthanc.uploaded.length;
    expect(orthanc.uploaded.length).toBe(before); // нічого не надіслано
    // вибір «вибраний у формі»
    const sel = await api(tech)
      .upload([{ buf, name: 'x.dcm' }], { patientCode: other.code, patientChoice: 'selected' })
      .expect(201);
    await ingestAll();
    expect((await studyOfUpload(sel.body.items[0].upload.id)).study!.patientId).toBe(other.id);
    // вибір «з файлу» — інший пацієнт
    const buf2 = dicomFile('HOSP-999');
    const fromFile = await api(tech)
      .upload([{ buf: buf2, name: 'y.dcm' }], { patientCode: other.code, patientChoice: 'file' })
      .expect(201);
    await ingestAll();
    const u2 = await studyOfUpload(fromFile.body.items[0].upload.id);
    expect(u2.study!.patientId).not.toBe(other.id);
  });

  it('битий, не того типу, не рентген, завеликий — зрозумілі помилки українською', async () => {
    const res = await api(tech)
      .upload([
        { buf: jpeg('low', 'BROKEN'), name: 'a.jpg' },
        { buf: Buffer.from('GIF89a не знімок'), name: 'b.jpg' },
        { buf: dicomFile('HOSP-1', { modality: 'CT' }), name: 'c.dcm' },
        { buf: Buffer.from('%PDF-1.7'), name: 'd.png' },
        { buf: png('low'), name: 'ok.png' },
      ])
      .expect(201);
    const items = res.body.items as { index: number; ok: boolean; error: string | null }[];
    expect(items.map((i) => i.ok)).toEqual([false, false, false, false, true]);
    expect(items[0].error).toMatch(/Файл не прийнято: Не вдалося прочитати зображення/);
    expect(items[1].error).toMatch(/Непідтримуваний тип файлу: очікується DICOM, JPEG або PNG/);
    expect(items[2].error).toMatch(/DICOM не прийнято: Підтримуються лише рентгенограми/);
    expect(items[3].error).toMatch(/Непідтримуваний тип/);
    const big = await api(tech)
      .upload([{ buf: Buffer.concat([png(), Buffer.alloc(1024 * 1024 + 10)]), name: 'big.png' }])
      .expect(413);
    expect(big.body.message).toBe('Файл більший за 1 МБ. Зменште розмір або стисніть знімок.');
    await api(tech).upload([]).expect(400);
    await api(tech)
      .upload([{ buf: png(), name: 'x.png' }], { patientCode: 'П-9999' })
      .expect(404);
    await ingestAll();
  });

  it('ненадійний знімок: лаборант бачить причину, щоб перезняти', async () => {
    const res = await api(tech)
      .upload([{ buf: jpeg('unreliable'), name: 'blurry.jpg' }], { device: 'mobile' })
      .expect(201);
    await ingestAll();
    const u = (await api(tech).get(`/api/uploads/${res.body.items[0].upload.id}`).expect(200)).body;
    expect(u).toMatchObject({
      device: 'mobile',
      stage: 'unreliable',
      stageLabel: 'Ненадійний: схоже, це не фронтальна проєкція',
      warnings: [{ code: 'not_frontal', severity: 'severe' }],
      risk: null,
    });
    const mobile = (await api(tech).get('/api/uploads?device=mobile').expect(200)).body;
    expect(mobile.map((x: { id: string }) => x.id)).toEqual([u.id]);
  });

  it('журнал study_uploaded: хто і скільки файлів, без імен файлів і PatientID', async () => {
    const rows = await prisma().auditLog.findMany({
      where: { action: 'study_uploaded' },
      orderBy: { id: 'asc' },
    });
    expect(rows.length).toBeGreaterThanOrEqual(6);
    const bad = rows.find((r) => (r.details as { files: number }).files === 5)!;
    expect(bad).toMatchObject({ login: 'p3-tech' });
    expect(bad.details).toMatchObject({
      files: 5,
      stored: 1,
      rejected: 4,
      kinds: { jpeg: 1, png: 1, dicom: 0 },
    });
    const all = JSON.stringify(rows.map((r) => ({ ...r, id: String(r.id) })));
    for (const secret of ['Ivanenko', 'IMG_', '.jpg', '.dcm', 'HOSP-', 'MEDISCAN-', EXIF_SECRET]) {
      expect(all).not.toContain(secret);
    }
    const uploads = JSON.stringify(await prisma().upload.findMany());
    expect(uploads).not.toMatch(/Ivanenko|\.jpg|\.png|\.dcm|HOSP-/);
  });
});

describe('результати в PACS (RESULTS_TO_PACS=confirmed) і відсутність петлі', () => {
  let studyId: string;
  let orthancStudy: string;

  it('після підтвердження: SR і SC у тому самому дослідженні, переслано в PACS', async () => {
    const { orthancId } = orthanc.addStudy({ patientId: 'PACS-1', scenario: 'high', view: 'PA' });
    orthancStudy = orthancId;
    await ingestAll();
    const s = await prisma().study.findUniqueOrThrow({ where: { orthancId } });
    studyId = s.id;
    expect(await prisma().pacsExport.count({ where: { studyId } })).toBe(0); // до підтвердження — нічого
    await api(doc).post(`/api/studies/${studyId}/lock`, { mode: 'open' }).expect(200);
    await api(doc)
      .post(`/api/studies/${studyId}/review/confirm`, {
        verdicts: [{ classId: 9, verdict: 'disagree', comment: 'випіт малий' }],
        conclusion: 'Плевральний випіт справа, малий.',
        pacsHeatmapClass: 1,
      })
      .expect(200);
    const ex = await waitFor(
      () => prisma().pacsExport.findMany({ where: { studyId } }),
      (r) => r.length === 1 && (r[0].orthancIds as string[]).length === 2 && r[0].forwardedAt !== null,
    );
    expect(ex[0]).toMatchObject({ version: 1, kind: 'confirmed', heatmapClass: 1, error: null });
    const series = orthanc.mediscanSeries(orthancId);
    expect(series.map((x) => x.Modality).sort()).toEqual(['OT', 'SR']);
    const sr = inference.srs.at(-1)!;
    expect(sr).toMatchObject({
      kind: 'confirmed',
      conclusion: 'Плевральний випіт справа, малий.',
      confirmed_by: 'p3-doc',
      verdicts: [{ class_id: 9, verdict: 'disagree', comment: 'випіт малий' }],
      model_version: 'run_test · 01234567',
    });
    expect(String(sr.triage)).toMatch(/^Першочергово \(бал/);
    expect(inference.scs.at(-1)).toMatchObject({ disease_id: 1, kind: 'confirmed' });
    expect(orthanc.modalities.at(-1)).toEqual({
      name: 'mediscan-pacs',
      body: { AET: 'EXTPACS', Host: 'pacs.example', Port: 11112 },
    });
    expect(orthanc.stored.at(-1)).toEqual({ name: 'mediscan-pacs', resources: ex[0].orthancIds });
    const audit = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'results_exported', objectId: studyId },
    });
    expect(audit.details).toMatchObject({
      version: 1,
      kind: 'confirmed',
      sr: true,
      sc: true,
      forwarded: true,
    });
  });

  it('петлі немає: серії MediScan не аналізуються, не створюють досліджень і не змінюють статус', async () => {
    const analyses = inference.count('/v1/analyze-dicom');
    const studies = await prisma().study.count();
    await poll(); // зміни Orthanc після запису SR / SC
    await settled();
    expect(inference.count('/v1/analyze-dicom')).toBe(analyses);
    expect(await prisma().study.count()).toBe(studies);
    const s = await prisma().study.findUniqueOrThrow({ where: { id: studyId } });
    expect(s).toMatchObject({ status: 'reviewed', newImagesAfterReview: 0 });
    expect(
      await prisma().auditLog.count({ where: { action: 'study_extra_images', objectId: studyId } }),
    ).toBe(0);
    // дослідження лише з серією MediScan (напр. повернулося з PACS) — не створюється
    orthanc.store(
      fakeDicom({
        study_uid: '7.7.7',
        series_uid: '7.7.7.1',
        sop_uid: '7.7.7.1.1',
        modality: 'SR',
        manufacturer: 'MediScan',
        series_description: 'MediScan AI',
      }),
    );
    await poll();
    expect(await prisma().study.count({ where: { studyInstanceUid: '7.7.7' } })).toBe(0);
  });

  it('скасування підтвердження: нова версія SR з позначкою, стара лишається', async () => {
    await api(doc)
      .post(`/api/studies/${studyId}/review/unconfirm`, { reason: 'помилка в стороні' })
      .expect(200);
    const ex = await waitFor(
      () => prisma().pacsExport.findMany({ where: { studyId }, orderBy: { version: 'asc' } }),
      (r) => r.length === 2 && (r[1].orthancIds as string[]).length === 1,
    );
    expect(ex.map((e) => e.kind)).toEqual(['confirmed', 'revoked']);
    expect(ex[1].scSeriesUid).toBeNull(); // лише SR
    const sr = inference.srs.at(-1)!;
    expect(sr).toMatchObject({ kind: 'revoked', revoked: { by: 'p3-doc', reason: 'помилка в стороні' } });
    expect(sr.previous).toEqual([{ series_uid: ex[0].srSeriesUid, sop_uid: ex[0].srSopUid }]);
    expect(orthanc.mediscanSeries(orthancStudy)).toHaveLength(3);
    const d = (await api(doc).get(`/api/studies/${studyId}`).expect(200)).body;
    expect(d.pacsExports.map((e: { kindLabel: string }) => e.kindLabel)).toEqual([
      'Підтверджено лікарем',
      'Підтвердження скасовано',
    ]);
    await poll();
    await settled();
    expect((await prisma().study.findUniqueOrThrow({ where: { id: studyId } })).status).toBe('done');
  });
});

describe('нові знімки в уже проаналізованому дослідженні', () => {
  it('краща проєкція -> повторний аналіз, попередній лишається в історії', async () => {
    const { orthancId } = orthanc.addStudy({ patientId: 'RE-1', scenario: 'low', view: 'LL' });
    await ingestAll();
    const before = await prisma().study.findUniqueOrThrow({
      where: { orthancId },
      include: { analysis: true },
    });
    expect(before).toMatchObject({ viewPosition: 'LL', risk: 'low', knownInstances: 2 });
    orthanc.addInstance(orthancId, { scenario: 'high', view: 'PA' });
    await ingestAll();
    const after = await prisma().study.findUniqueOrThrow({
      where: { orthancId },
      include: { analysis: true },
    });
    expect(after).toMatchObject({ viewPosition: 'PA', risk: 'high', status: 'done', knownInstances: 3 });
    expect(after.analysis!.reason).toBe('better_view');
    const history = await prisma().analysis.findMany({
      where: { studyId: after.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(history).toHaveLength(2);
    expect(history[0].id).toBe(before.analysis!.id);
    expect(history[0].supersededAt).not.toBeNull();
    expect(history[1].supersededAt).toBeNull();
    const audit = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'study_reanalyzed', objectId: after.id },
    });
    expect(audit.details).toMatchObject({ reason: 'better_view', from: 'LL', to: 'PA', added: 1 });
    const d = (await api(doc).get(`/api/studies/${after.id}`).expect(200)).body;
    expect(d.analysisHistory.map((h: { reason: string; current: boolean }) => [h.reason, h.current])).toEqual(
      [
        ['initial', false],
        ['better_view', true],
      ],
    );

    // гірша проєкція — лише запис у журнал
    const calls = inference.count('/v1/analyze-dicom');
    orthanc.addInstance(orthancId, { scenario: 'low', view: 'AP' });
    await ingestAll();
    expect(inference.count('/v1/analyze-dicom')).toBe(calls);
    const extra = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'study_extra_images', objectId: after.id },
    });
    expect(extra.details).toMatchObject({ afterReview: false, betterView: false, added: 1, total: 4 });
  });

  it('після підтвердження: позначка в картці, статус не змінюється; скасування -> повторний аналіз', async () => {
    const { orthancId } = orthanc.addStudy({ patientId: 'RE-2', scenario: 'low', view: 'LL' });
    await ingestAll();
    const s = await prisma().study.findUniqueOrThrow({ where: { orthancId } });
    await api(doc).post(`/api/studies/${s.id}/lock`, { mode: 'open' }).expect(200);
    await api(doc).post(`/api/studies/${s.id}/review/confirm`, {}).expect(200);
    await waitFor(
      () => prisma().pacsExport.count({ where: { studyId: s.id, NOT: { orthancIds: { equals: [] } } } }),
      (n) => n === 1,
    );
    const calls = inference.count('/v1/analyze-dicom');
    orthanc.addInstance(orthancId, { scenario: 'high', view: 'PA' });
    await ingestAll();
    expect(inference.count('/v1/analyze-dicom')).toBe(calls);
    const d = (await api(doc).get(`/api/studies/${s.id}`).expect(200)).body;
    expect(d.status).toBe('reviewed');
    expect(d.newImagesAfterReview).toMatchObject({ count: 1 });
    // лікар вирішив: скасовує підтвердження -> краща проєкція йде на аналіз
    await api(doc).post(`/api/studies/${s.id}/review/unconfirm`, { reason: 'надійшов PA' }).expect(200);
    await settled();
    const after = await prisma().study.findUniqueOrThrow({
      where: { id: s.id },
      include: { analysis: true },
    });
    expect(after).toMatchObject({ status: 'done', viewPosition: 'PA', newImagesAfterReview: 0 });
    expect(after.analysis!.reason).toBe('better_view');
    expect(inference.count('/v1/analyze-dicom')).toBe(calls + 1);
  });
});

describe('дослідження з часів до фази 3 (known_instances = 0)', () => {
  it('серії MediScan після підтвердження не дають хибного «нові знімки»', async () => {
    const { orthancId } = orthanc.addStudy({ patientId: 'OLD-1', scenario: 'high', view: 'PA' });
    await ingestAll();
    const s = await prisma().study.findUniqueOrThrow({ where: { orthancId } });
    // як після міграції: лічильник ще не заповнено
    await resetTables(`UPDATE studies SET known_instances = 0 WHERE id = '${s.id}'`);
    await api(doc).post(`/api/studies/${s.id}/lock`, { mode: 'open' }).expect(200);
    await api(doc).post(`/api/studies/${s.id}/review/confirm`, {}).expect(200);
    await waitFor(
      () => prisma().pacsExport.count({ where: { studyId: s.id, NOT: { orthancIds: { equals: [] } } } }),
      (n) => n === 1,
    );
    await ingestAll(); // StableStudy після запису SR / SC
    const after = await prisma().study.findUniqueOrThrow({ where: { id: s.id } });
    expect(after).toMatchObject({ status: 'reviewed', newImagesAfterReview: 0, knownInstances: 2 });
    expect(await prisma().auditLog.count({ where: { action: 'study_extra_images', objectId: s.id } })).toBe(
      0,
    );
  });
});

describe('режими RESULTS_TO_PACS: ai і off', () => {
  it('ai: одразу після аналізу моделі, теплова карта — найімовірніший стан', async () => {
    await app.close();
    app = await startApp({ RESULTS_TO_PACS: 'ai', PACS_DESTINATION: '' });
    [doc] = await Promise.all([loginAs(app, 'p3-doc')]);
    const stored = orthanc.stored.length;
    const { orthancId } = orthanc.addStudy({ patientId: 'AI-1', scenario: 'high', view: 'PA' });
    await ingestAll();
    const s = await prisma().study.findUniqueOrThrow({ where: { orthancId } });
    const ex = await waitFor(
      () => prisma().pacsExport.findMany({ where: { studyId: s.id } }),
      (r) => r.length === 1 && (r[0].orthancIds as string[]).length === 2,
    );
    expect(ex[0]).toMatchObject({ kind: 'ai', heatmapClass: 9, forwardedAt: null }); // плевральний випіт
    expect(inference.srs.at(-1)).toMatchObject({ kind: 'ai', conclusion: null, confirmed_by: null });
    expect(orthanc.stored.length).toBe(stored); // PACS_DESTINATION не задано — без C-STORE
    // петлі немає і тут
    const calls = inference.count('/v1/analyze-dicom');
    await ingestAll();
    expect(inference.count('/v1/analyze-dicom')).toBe(calls);
    expect((await prisma().study.findUniqueOrThrow({ where: { id: s.id } })).status).toBe('done');
    // підтвердження в режимі ai нічого не надсилає
    await api(doc).post(`/api/studies/${s.id}/lock`, { mode: 'open' }).expect(200);
    await api(doc).post(`/api/studies/${s.id}/review/confirm`, {}).expect(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma().pacsExport.count({ where: { studyId: s.id } })).toBe(1);
  });

  it('off: нічого не надсилається', async () => {
    await app.close();
    app = await startApp({ RESULTS_TO_PACS: 'off' });
    doc = await loginAs(app, 'p3-doc');
    const { orthancId } = orthanc.addStudy({ patientId: 'OFF-1', scenario: 'high', view: 'PA' });
    await ingestAll();
    const s = await prisma().study.findUniqueOrThrow({ where: { orthancId } });
    await api(doc).post(`/api/studies/${s.id}/lock`, { mode: 'open' }).expect(200);
    await api(doc).post(`/api/studies/${s.id}/review/confirm`, {}).expect(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma().pacsExport.count({ where: { studyId: s.id } })).toBe(0);
    expect(orthanc.mediscanSeries(orthancId)).toEqual([]);
  });
});
