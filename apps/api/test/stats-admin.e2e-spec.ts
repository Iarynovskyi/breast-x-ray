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
import { FakeInference, FakeOrthanc } from './mocks';

const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/15';
const TZ = 'Europe/Kyiv';

let orthanc: FakeOrthanc;
let inference: FakeInference;
let app: INestApplication;
let doc: Client;
let tech: Client;
let admin: Client;

const prisma = () => app.get(PrismaService);
const poll = () => app.get(OrthancPoller).pollOnce();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 20_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (ok(v)) return v;
    if (Date.now() > end) throw new Error(`waitFor: таймаут, останнє значення ${JSON.stringify(v)}`);
    await sleep(100);
  }
}
const settled = () =>
  waitFor(
    () => prisma().study.findMany({ select: { status: true } }),
    (rows) => rows.every((r) => r.status !== 'received' && r.status !== 'analyzing'),
  );

const api = (c: Client) => ({
  get: (p: string) => request(app.getHttpServer()).get(p).set('Cookie', c.cookie),
  post: (p: string, body?: object) =>
    request(app.getHttpServer()).post(p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).send(body),
  put: (p: string, body?: object) =>
    request(app.getHttpServer()).put(p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).send(body),
});

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
const shift = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const ids: Record<string, string> = {};

async function verdict(
  id: string,
  verdicts: { classId: number; verdict: 'agree' | 'disagree'; comment?: string }[],
) {
  await api(doc).post(`/api/studies/${id}/lock`, { mode: 'open' }).expect(200);
  await api(doc).put(`/api/studies/${id}/review`, { verdicts }).expect(200);
}
const C = { cardiomegaly: 1, fracture: 5, noFinding: 8, effusion: 9, devices: 13 };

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
    QUEUE_PREFIX: 'mediscan-e2e-p4',
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'e2e',
    ORTHANC_PASSWORD: 'orthanc-secret',
    INFERENCE_URL: inference.url,
    PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
    ORTHANC_POLL_ENABLED: 'false',
    ANALYSIS_BACKOFF_MS: '50',
    RESULTS_TO_PACS: 'off',
    PACS_DESTINATION: 'EXTPACS@pacs.example:11112',
    HOSPITAL_TZ: TZ,
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  await resetTables(
    'TRUNCATE uploads, pacs_exports, review_verdicts, reviews, analyses, studies, patients, orthanc_cursor, app_settings RESTART IDENTITY CASCADE; ALTER SEQUENCE patient_code_seq RESTART WITH 1',
  );
  await resetTables(
    `UPDATE users SET is_active = false WHERE 'admin' = ANY(roles) AND login NOT LIKE 'p4-%'`,
  );
  await ensureUser(app, 'p4-doc', ['doctor']);
  await ensureUser(app, 'p4-tech', ['technician']);
  await ensureUser(app, 'p4-admin', ['admin']);
  [doc, tech, admin] = await Promise.all(['p4-doc', 'p4-tech', 'p4-admin'].map((l) => loginAs(app, l)));

  for (const [k, scenario, view] of [
    ['A', 'high', 'PA'],
    ['B', 'high', 'AP'],
    ['C', 'low', 'PA'],
    ['D', 'low', 'PA'],
    ['E', 'unreliable', 'LL'],
  ] as const) {
    ids[k] = orthanc.addStudy({ patientId: `STATS-${k}`, scenario, view }).orthancId;
  }
  await poll();
  await settled();
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('SCN:low:END')]);
  await request(app.getHttpServer())
    .post('/api/uploads')
    .set('Cookie', tech.cookie)
    .set('X-CSRF-Token', tech.csrf)
    .attach('files', jpeg, 'f.jpg')
    .expect(201);
  await poll();
  await settled();
  for (const s of await prisma().study.findMany({ include: { uploads: true } })) {
    const key = s.uploads.length ? 'F' : Object.keys(ids).find((k) => ids[k] === s.orthancId)!;
    ids[key] = s.id;
  }
  await verdict(ids.C, [
    { classId: C.noFinding, verdict: 'disagree', comment: 'СЕКРЕТНИЙ КОМЕНТАР: тінь справа' },
  ]);
  await verdict(ids.D, [
    { classId: C.devices, verdict: 'agree' },
    { classId: C.noFinding, verdict: 'agree' },
  ]);
  await verdict(ids.F, [{ classId: C.fracture, verdict: 'agree' }]);
  await verdict(ids.A, [
    { classId: C.effusion, verdict: 'agree' },
    { classId: C.cardiomegaly, verdict: 'disagree' },
  ]);
  await api(doc).post(`/api/studies/${ids.A}/review/confirm`, {}).expect(200);
  await api(doc).post(`/api/studies/${ids.B}/lock`, { mode: 'open' }).expect(200);
  await api(doc).post(`/api/studies/${ids.B}/review/confirm`, {}).expect(200);
});

afterAll(async () => {
  await app?.close();
  orthanc?.server.close();
  inference?.server.close();
});

describe('статистика', () => {
  it('точні числа на відомому наборі', async () => {
    const s = (await api(doc).get(`/api/stats?from=${today()}&to=${today()}`).expect(200)).body;
    expect(s.period).toMatchObject({ from: today(), to: today(), days: 1, timeZone: TZ });
    expect(s.studies).toEqual({ total: 6, dicom: 5, manual: 1 });
    expect(s.medianToReview).toMatchObject({ allCount: 2, highCount: 2 });
    expect(s.medianToReview.allMin).toBeGreaterThanOrEqual(0);
    expect(s.medianToReview.allMin).toBeLessThan(5);
    expect(s.deferrable).toEqual({
      analyzed: 6,
      deferrable: 3,
      share: 0.5,
      reviewed: 3,
      pathological: 1,
      pathologicalStudies: ['№0003'],
    });
    expect(s.agreement).toEqual({ agree: 4, total: 6, share: 4 / 6 });
    expect(s.byDay).toEqual([{ date: today(), high: 2, mid: 0, low: 3, other: 1 }]);
    const byClass = Object.fromEntries(
      s.byClass.map((c: { className: string; agree: number; total: number; low: boolean }) => [
        c.className,
        [c.agree, c.total, c.low],
      ]),
    );
    expect(byClass).toEqual({
      'Support Devices': [1, 1, false],
      Fracture: [1, 1, false],
      'Pleural Effusion': [1, 1, false],
      'No Finding': [1, 2, true],
      Cardiomegaly: [0, 1, true],
    });
    expect(s.byClass[0].className).toBeTruthy();
    expect(s.settings).toEqual([{ thresholdMethod: 'f1', triageTarget: 0.95, studies: 6 }]);
  });

  it('порожній період: нулі, порожні графіки', async () => {
    const y = shift(today(), -3);
    const s = (
      await api(admin)
        .get(`/api/stats?from=${y}&to=${shift(today(), -1)}`)
        .expect(200)
    ).body;
    expect(s.studies.total).toBe(0);
    expect(s.byDay).toHaveLength(3);
    expect(s.byDay.every((d: { high: number; other: number }) => d.high === 0 && d.other === 0)).toBe(true);
    expect(s.byClass).toEqual([]);
    expect(s.agreement.share).toBeNull();
    expect(s.medianToReview.allMin).toBeNull();
  });

  it('валідація періоду; лаборант: 403', async () => {
    await api(doc).get('/api/stats?from=2026-13-01&to=x').expect(400);
    await api(doc)
      .get(`/api/stats?from=${today()}&to=${shift(today(), -1)}`)
      .expect(400);
    await api(tech).get(`/api/stats?from=${today()}&to=${today()}`).expect(403);
  });

  it('CSV оцінок: рядок на оцінений стан, без PatientID і текстів коментарів; у журнал; лише адміністратор', async () => {
    await api(doc).get(`/api/stats/verdicts.csv?from=${today()}&to=${today()}`).expect(403);
    const res = await api(admin).get(`/api/stats/verdicts.csv?from=${today()}&to=${today()}`).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    const text = res.text.replace(/^\uFEFF/, '');
    const [head, ...rows] = text.trim().split('\r\n');
    expect(head).toBe(
      'study_number,class,model_level,probability,threshold,doctor_verdict,has_comment,view_position,source,model_version,threshold_method,triage_target,risk,received_at,confirmed,text',
    );
    expect(rows).toHaveLength(6);
    const c = rows.find((r) => r.startsWith('3,No Finding'))!;
    expect(c.split(',')).toEqual(
      expect.arrayContaining([
        '3',
        'No Finding',
        'disagree',
        '1',
        'PA',
        'dicom',
        'run_test · 01234567',
        'f1',
      ]),
    );
    expect(rows.find((r) => r.startsWith('6,Fracture'))).toContain(',manual,');
    for (const secret of ['STATS-', 'СЕКРЕТНИЙ', 'тінь', 'П-0']) expect(text).not.toContain(secret);
    const rec = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'stats_exported', login: 'p4-admin' },
      orderBy: { id: 'desc' },
    });
    expect(rec.details).toMatchObject({ from: today(), to: today(), rows: 6 });
  });
});

describe('адміністрування: користувачі', () => {
  it('останнього активного адміністратора не можна вимкнути чи позбавити ролі', async () => {
    const me = await prisma().user.findUniqueOrThrow({ where: { login: 'p4-admin' } });
    const r1 = await api(admin)
      .put(`/api/users/${me.id}/roles`, { roles: ['doctor'] })
      .expect(409);
    expect(r1.body.code).toBe('USER_LAST_ADMIN_ROLE');
    const created = (
      await api(admin)
        .post('/api/users', { login: 'p4-admin2', roles: ['admin'] })
        .expect(201)
    ).body;
    expect(created.temporaryPassword).toMatch(/.{10,}/);
    const id2 = created.user.id as string;
    await api(admin).post(`/api/users/${id2}/disable`).expect(200);
    await api(admin)
      .put(`/api/users/${me.id}/roles`, { roles: ['doctor'] })
      .expect(409);
    await api(admin).post(`/api/users/${id2}/enable`).expect(200);
    await ensureUser(app, 'p4-admin2', ['admin']);
    const c2 = await loginAs(app, 'p4-admin2');
    const upd = (
      await api(admin)
        .put(`/api/users/${id2}/roles`, { roles: ['doctor', 'technician'] })
        .expect(200)
    ).body;
    expect(upd.roles).toEqual(['doctor', 'technician']);
    await api(c2).get('/api/auth/me').expect(401);
    const rec = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'user_roles_changed', objectId: id2 },
    });
    expect(rec.details).toMatchObject({ from: ['admin'], to: ['doctor', 'technician'], sessionsClosed: 1 });
    await api(admin)
      .put(`/api/users/${me.id}/roles`, { roles: ['admin', 'doctor'] })
      .expect(200);
    await api(admin).get('/api/auth/me').expect(401);
    admin = await loginAs(app, 'p4-admin');
    expect((await api(admin).get('/api/auth/me').expect(200)).body.user.roles).toEqual(['admin', 'doctor']);
    await api(admin).put(`/api/users/${id2}/roles`, { roles: [] }).expect(400);
  });

  it('останнього адміністратора не вимкне й інший адміністратор', async () => {
    await ensureUser(app, 'p4-admin3', ['admin']);
    const c3 = await loginAs(app, 'p4-admin3');
    const me = await prisma().user.findUniqueOrThrow({ where: { login: 'p4-admin' } });
    await api(c3).post(`/api/users/${me.id}/disable`).expect(200);
    const id3 = (await prisma().user.findUniqueOrThrow({ where: { login: 'p4-admin3' } })).id;
    await api(c3)
      .put(`/api/users/${id3}/roles`, { roles: ['doctor'] })
      .expect(409);
    await api(c3).post(`/api/users/${me.id}/enable`).expect(200);
    admin = await loginAs(app, 'p4-admin');
  });
});

describe('адміністрування: модель, пороги, підключення', () => {
  it('картка моделі з сервісу моделі', async () => {
    const m = (await api(admin).get('/api/admin/model').expect(200)).body;
    expect(m).toMatchObject({
      available: true,
      classifier: { run: 'run_test', arch: 'convnext_small', weightsMd5: '0123456789abcdef' },
      metrics: { valMacroAuroc: 0.8121, testMacroAuroc: 0.8104, nihMacroAuroc10: 0.785 },
      defaults: { thresholdMethod: 'f1', triageTarget: '0.95' },
      thresholdMethods: ['youden', 'f1', 'spec90'],
    });
    expect(m.triagePoints['0.98'].deferred_share).toBe(0.045);
    expect(m.radiologist).toMatchObject({
      chexpert: {
        macroAuroc: 0.9005,
        ci95: [0.8832, 0.9172],
        images: 202,
        patients: 200,
        previous: { run: 'run_prev', auroc: 0.8675, delta: 0.033, deltaCi95: [0.0217, 0.0442] },
        perClass: {
          Atelectasis: { auroc: 0.8754, positives: 75 },
          Pneumothorax: { auroc: 0.7861, positives: 7, outsideMacro: true },
        },
      },
      mimic: { macroAuroc: 0.8229, studies: 46, images: 51, patients: 27, previous: { delta: 0.0084 } },
      nih: { macroAuroc10: 0.788, images: 25596, previous: { run: 'run_prev', delta: 0.0028 } },
      triageTest: {
        sens98: { sensitivity: 0.9852, deferredShare: 0.0404, missedAbnormal: 67 },
        sens95: { sensitivity: 0.9596, deferredShare: 0.0863, missedAbnormal: 183 },
        original: { sens98: { sensitivity: 0.9833 }, sens95: { sensitivity: 0.9535 } },
      },
    });
    expect(m.inputCheck).toEqual({
      arch: 'mobilenetv3_small_100',
      threshold: 0.042,
      softThreshold: 0.00001,
      xray: {
        hardClean: { rate: 0.0011, ci95: [0.0006, 0.0018], k: 13, n: 12185 },
        hardPhoto: { rate: 0.0046, ci95: [0.0035, 0.006], k: 56, n: 12185 },
        softClean: { rate: 0.0058, ci95: [0.0046, 0.0073], k: 71, n: 12185 },
        softPhoto: { rate: 0.0274, ci95: [0.0247, 0.0305], k: 334, n: 12185 },
      },
      notXray: {
        imagenette_val_gray: { rate: 1, ci95: [0.999, 1], k: 3925, n: 3925 },
        lfw_test: { rate: 1, ci95: [0.9981, 1], k: 2006, n: 2006 },
      },
    });
    const about = (await api(admin).get('/api/about').expect(200)).body;
    expect(about.model.inputCheck.threshold).toBe(0.042);
    expect(about.model.radiologist.chexpert.macroAuroc).toBe(0.9005);
    expect(about.lowAccuracy.classes).toEqual(['Pneumonia']);
  });

  it('зміна порогу й цілі: у журнал і в БД; діє лише на нові дослідження', async () => {
    const before = (await api(admin).get('/api/admin/settings').expect(200)).body;
    expect(before).toMatchObject({
      thresholdMethod: null,
      triageTarget: null,
      effective: { thresholdMethod: 'f1', triageTarget: '0.95' },
    });
    await api(admin).put('/api/admin/settings', { thresholdMethod: 'max' }).expect(400);
    await api(doc).put('/api/admin/settings', { thresholdMethod: 'spec90' }).expect(403);
    const after = (
      await api(admin)
        .put('/api/admin/settings', { thresholdMethod: 'spec90', triageTarget: '0.98' })
        .expect(200)
    ).body;
    expect(after).toMatchObject({
      thresholdMethod: 'spec90',
      triageTarget: '0.98',
      updatedBy: 'p4-admin',
      effective: { thresholdMethod: 'spec90', triageTarget: '0.98' },
    });
    const rec = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'settings_changed', login: 'p4-admin' },
      orderBy: { id: 'desc' },
    });
    expect(rec.details).toMatchObject({
      changes: [
        { key: 'threshold_method', from: 'f1', to: 'spec90' },
        { key: 'triage_target', from: '0.95', to: '0.98' },
      ],
    });
    const calls = inference.analyzeFields.length;
    const { orthancId } = orthanc.addStudy({ patientId: 'STATS-NEW', scenario: 'high' });
    await poll();
    await settled();
    expect(inference.analyzeFields.slice(calls)).toEqual([
      { threshold_method: 'spec90', triage_target: '0.98' },
    ]);
    const fresh = await prisma().study.findUniqueOrThrow({
      where: { orthancId },
      include: { analysis: true },
    });
    expect(fresh.analysis).toMatchObject({ thresholdMethod: 'spec90', triageTarget: 0.98 });
    const old = await prisma().study.findUniqueOrThrow({ where: { id: ids.A }, include: { analysis: true } });
    expect(old.analysis).toMatchObject({ thresholdMethod: 'f1', triageTarget: 0.95 });
    const usage = (await api(admin).get('/api/admin/settings').expect(200)).body.usage;
    expect(usage).toEqual([
      { thresholdMethod: 'f1', triageTarget: 0.95, displayMethod: 'spec90', studies: 6 },
      { thresholdMethod: 'spec90', triageTarget: 0.98, displayMethod: 'spec90', studies: 1 },
    ]);
    const d = (await api(doc).get(`/api/studies/${fresh.id}`).expect(200)).body;
    expect(d.analysis.thresholdMethod).toBe('spec90');
    expect(d.analysis.triage.targetSensitivity).toBe(0.98);
  });

  it('підключення: Orthanc, модель, Redis, БД; DICOM-вузол; останнє дослідження; PACS лише показ', async () => {
    const c = (await api(admin).get('/api/admin/connections').expect(200)).body;
    expect(c.orthanc).toMatchObject({ ok: true, aet: 'MEDISCAN', dicomPort: 4242 });
    expect(c.inference).toMatchObject({ ok: true });
    expect(c.redis).toMatchObject({ ok: true });
    expect(c.db).toEqual({ ok: true });
    expect(c.lastStudy.numberLabel).toBe('№0007');
    expect(c.lastDeviceStudy.source).toBe('dicom');
    expect(c.pacs).toMatchObject({ resultsToPacs: 'off', destination: 'EXTPACS@pacs.example:11112' });
    expect(c.pacs.resultsLang).toBe('en');
    inference.down = true;
    const down = (await api(admin).get('/api/admin/connections').expect(200)).body;
    expect(down.inference.ok).toBe(false);
    expect((await api(admin).get('/api/admin/model').expect(200)).body.available).toBe(false);
    inference.down = false;
  });
});

describe('журнал дій', () => {
  it('фільтри: дослідження (номер), дія, користувач, дата; пагінація', async () => {
    const byStudy = (await api(admin).get('/api/audit?study=%E2%84%960001&pageSize=100').expect(200)).body;
    expect(byStudy.total).toBeGreaterThan(0);
    expect(byStudy.items.every((r: { objectId: string }) => r.objectId === ids.A)).toBe(true);
    const actions = new Set(byStudy.items.map((r: { action: string }) => r.action));
    expect(actions).toEqual(new Set(['study_opened', 'review_saved', 'review_confirmed']));
    const confirmed = (await api(admin).get('/api/audit?action=review_confirmed&login=p4-doc').expect(200))
      .body;
    expect(confirmed.total).toBe(2);
    const byLogin = (await api(admin).get('/api/audit?login=p4-tech&pageSize=100').expect(200)).body;
    expect(byLogin.items.every((r: { login: string }) => r.login === 'p4-tech')).toBe(true);
    const future = new Date(Date.now() + 3_600_000).toISOString();
    expect((await api(admin).get(`/api/audit?from=${future}`).expect(200)).body.total).toBe(0);
    const p1 = (await api(admin).get('/api/audit?pageSize=3&page=1').expect(200)).body;
    const p2 = (await api(admin).get('/api/audit?pageSize=3&page=2').expect(200)).body;
    expect(p1.items).toHaveLength(3);
    expect(p2.items[0].id).not.toBe(p1.items[0].id);
    await api(admin).get('/api/audit?study=abc').expect(200);
  });

  it('CSV журналу з фільтрами; експорт пишеться в журнал', async () => {
    const res = await api(admin).get('/api/audit.csv?action=review_confirmed&login=p4-doc').expect(200);
    const rows = res.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(rows[0]).toBe('id,at,login,action,text,object_type,object_id,details,ip');
    expect(rows).toHaveLength(3);
    expect(rows.slice(1).every((r) => r.includes(',p4-doc,review_confirmed,'))).toBe(true);
    const rec = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'audit_exported', login: 'p4-admin' },
      orderBy: { id: 'desc' },
    });
    expect(rec.details).toMatchObject({ rows: 2, filters: { action: 'review_confirmed', login: 'p4-doc' } });
  });
});

describe('журнал: фільтр за діями', () => {
  it('кожна дія зі схеми приймається фільтром', async () => {
    for (const action of [
      'settings_changed',
      'stats_exported',
      'study_uploaded',
      'results_exported',
      'login_rate_limited',
    ]) {
      const r = (await api(admin).get(`/api/audit?action=${action}`).expect(200)).body;
      expect(r.items.every((x: { action: string }) => x.action === action)).toBe(true);
    }
    expect(
      (await api(admin).get('/api/audit?action=settings_changed&login=p4-admin').expect(200)).body.total,
    ).toBe(1);
    await api(admin).get('/api/audit?action=nonsense').expect(400);
  });
});
