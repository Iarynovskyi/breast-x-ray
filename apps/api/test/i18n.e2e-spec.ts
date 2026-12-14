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

let orthanc: FakeOrthanc;
let inference: FakeInference;
let app: INestApplication;
let admin: Client;
let doc: Client;

type Pred = { name_en: string; level: string; risk_level: string; display_threshold: number };

const prisma = () => app.get(PrismaService);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const api = (c: Client) => ({
  get: (p: string) => request(app.getHttpServer()).get(p).set('Cookie', c.cookie),
  post: (p: string, body?: object) =>
    request(app.getHttpServer()).post(p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).send(body),
  put: (p: string, body?: object) =>
    request(app.getHttpServer()).put(p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).send(body),
  patch: (p: string, body?: object) =>
    request(app.getHttpServer()).patch(p).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).send(body),
});

async function settled() {
  const end = Date.now() + 20_000;
  for (;;) {
    const rows = await prisma().study.findMany({ select: { status: true } });
    if (rows.length && rows.every((r) => r.status !== 'received' && r.status !== 'analyzing')) return;
    if (Date.now() > end) throw new Error('аналіз не завершився');
    await sleep(100);
  }
}

let seq = 0;
async function analyzed(scenario: string): Promise<string> {
  const { uid } = orthanc.addStudy({ patientId: `I18N-${++seq}`, scenario });
  await app.get(OrthancPoller).pollOnce();
  await settled();
  return (await prisma().study.findUniqueOrThrow({ where: { studyInstanceUid: uid } })).id;
}

async function startApp(extra: Record<string, string> = {}): Promise<INestApplication> {
  Object.assign(process.env, { RESULTS_LANG: 'en' }, extra);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const a = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(a);
  await a.listen(0, '127.0.0.1');
  return a;
}

beforeAll(async () => {
  const { appUrl } = testEnv();
  orthanc = await new FakeOrthanc(`Basic ${Buffer.from('e2e:orthanc-secret').toString('base64')}`).start();
  inference = await new FakeInference().start();
  inference.thresholds = { spec90: { Atelectasis: 0.6, Edema: 0.99 } };
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  redis.disconnect();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: appUrl,
    REDIS_URL,
    QUEUE_PREFIX: 'mediscan-e2e-i18n',
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'e2e',
    ORTHANC_PASSWORD: 'orthanc-secret',
    INFERENCE_URL: inference.url,
    PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
    ORTHANC_POLL_ENABLED: 'false',
    ANALYSIS_BACKOFF_MS: '50',
    RESULTS_TO_PACS: 'confirmed',
    PACS_DESTINATION: '',
    DEMO_SHOW_TRUTH: 'false',
  });
  await resetTables(
    'TRUNCATE uploads, pacs_exports, review_verdicts, reviews, analyses, studies, patients, orthanc_cursor, app_settings RESTART IDENTITY CASCADE; ALTER SEQUENCE patient_code_seq RESTART WITH 1',
  );
  app = await startApp();
  await ensureUser(app, 'i18n-admin', ['admin', 'doctor']);
  await ensureUser(app, 'i18n-doc', ['doctor']);
  await prisma().user.updateMany({ where: { login: { startsWith: 'i18n-' } }, data: { locale: 'en' } });
  admin = await loginAs(app, 'i18n-admin');
  doc = await loginAs(app, 'i18n-doc');
}, 60_000);

afterAll(async () => {
  await app?.close();
  orthanc?.server.close();
  inference?.server.close();
});

const pred = (d: { analysis: { predictions: Pred[] } }, name: string) =>
  d.analysis.predictions.find((p) => p.name_en === name)!;

describe('поріг показу', () => {
  let spec90Study: string;

  it('за замовчуванням spec90: стан нижче порогу показу: «малоймовірно», ризик і пояснення його враховують', async () => {
    spec90Study = await analyzed('modellikely');
    const d = (await api(doc).get(`/api/studies/${spec90Study}`).expect(200)).body;
    expect(d.analysis.displayMethod).toBe('spec90');
    expect(pred(d, 'Atelectasis')).toMatchObject({
      level: 'unlikely',
      risk_level: 'possible',
      display_threshold: 0.6,
    });
    expect(d.risk).toBe('mid');
    expect(d.riskReason.hiddenPossible).toEqual([
      { name_en: 'Atelectasis', probability: 0.42, hidden: true },
    ]);
    const row = (await api(doc).get('/api/studies').expect(200)).body.items.find(
      (s: { id: string }) => s.id === spec90Study,
    );
    expect(row.findings.map((f: { name_en: string }) => f.name_en)).not.toContain('Atelectasis');
  });

  it('ієрархія показу: ателектаз ховає затемнення в списку й шаблоні, у 14 станах воно лишається', async () => {
    const id = await analyzed('hierarchy');
    const d = (await api(doc).get(`/api/studies/${id}`).expect(200)).body;
    expect(d.analysis.predictions).toHaveLength(14);
    expect(pred(d, 'Lung Opacity')).toMatchObject({ level: 'likely', covered_by: ['Atelectasis'] });
    expect(pred(d, 'Enlarged Cardiomediastinum')).toMatchObject({ level: 'likely', covered_by: [] });
    expect(d.summary).toContain('atelectasis');
    expect(d.summary).toContain('enlarged cardiomediastinum');
    expect(d.summary).not.toContain('lung opacity');
    const row = (await api(doc).get('/api/studies').expect(200)).body.items.find(
      (s: { id: string }) => s.id === id,
    );
    const names = row.findings.map((f: { name_en: string }) => f.name_en);
    expect(names).toEqual(expect.arrayContaining(['Atelectasis', 'Enlarged Cardiomediastinum']));
    expect(names).not.toContain('Lung Opacity');
  });

  it('загальна ознака сама по собі (затемнення 90 %): «переглянути» з поясненням, не «першочергово»', async () => {
    const id = await analyzed('generalonly');
    const d = (await api(doc).get(`/api/studies/${id}`).expect(200)).body;
    expect(d.risk).toBe('mid');
    expect(d.riskReason).toMatchObject({
      risk: 'mid',
      strong: [],
      generalStrong: [{ name_en: 'Lung Opacity', probability: 0.9 }],
      likelyNonCritical: [],
    });
    expect(pred(d, 'Lung Opacity')).toMatchObject({ level: 'likely', affects_risk: true });
  });

  it('перевірка входу: not_xray ненадійний («Перезняти»), maybe_not_xray лише попередження', async () => {
    const no = (
      await api(doc)
        .get(`/api/studies/${await analyzed('notxray')}`)
        .expect(200)
    ).body;
    expect(no.status).toBe('unreliable');
    expect(no.analysis.inputWarnings).toEqual([
      expect.objectContaining({ code: 'not_xray', severity: 'severe' }),
    ]);
    const maybe = (
      await api(doc)
        .get(`/api/studies/${await analyzed('maybexray')}`)
        .expect(200)
    ).body;
    expect(maybe.status).toBe('done');
    expect(maybe.analysis.inputWarnings).toEqual([
      expect.objectContaining({ code: 'maybe_not_xray', severity: 'warning' }),
    ]);
  });

  it('критичний стан порогом показу не ховається', async () => {
    const id = await analyzed('critpossible');
    const d = (await api(doc).get(`/api/studies/${id}`).expect(200)).body;
    expect(pred(d, 'Edema')).toMatchObject({ level: 'possible', display_threshold: 0.3 });
    expect(d.risk).toBe('mid');
  });

  it('перемикання пишеться в журнал; ризик той самий, рівні інші; старі аналізи не перераховуються', async () => {
    await api(doc).put('/api/admin/settings', { displayMethod: 'risk' }).expect(403);
    await api(admin).put('/api/admin/settings', { displayMethod: 'nope' }).expect(400);
    const after = (await api(admin).put('/api/admin/settings', { displayMethod: 'risk' }).expect(200)).body;
    expect(after.displayMethod).toBe('risk');
    const rec = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'settings_changed' },
      orderBy: { id: 'desc' },
    });
    expect(JSON.stringify(rec.details)).toContain('display_method');

    const id = await analyzed('modellikely');
    const fresh = (await api(doc).get(`/api/studies/${id}`).expect(200)).body;
    const old = (await api(doc).get(`/api/studies/${spec90Study}`).expect(200)).body;
    expect(fresh.analysis.displayMethod).toBe('risk');
    expect(pred(fresh, 'Atelectasis').level).toBe('possible');
    expect(fresh.risk).toBe(old.risk);
    expect(fresh.riskReason).toBeNull();
    expect(old.analysis.displayMethod).toBe('spec90');
    expect(pred(old, 'Atelectasis').level).toBe('unlikely');
    await api(admin).put('/api/admin/settings', { displayMethod: 'spec90' }).expect(200);
  });
});

describe('мова профілю і шаблон висновку', () => {
  it('за замовчуванням en; PATCH /api/auth/me зберігає мову, пише в журнал, діє після нового входу', async () => {
    expect((await api(doc).get('/api/auth/me').expect(200)).body.user.locale).toBe('en');
    await api(doc).patch('/api/auth/me', { locale: 'de' }).expect(400);
    const r = (await api(doc).patch('/api/auth/me', { locale: 'uk' }).expect(200)).body;
    expect(r.user.locale).toBe('uk');
    const rec = await prisma().auditLog.findFirstOrThrow({
      where: { action: 'locale_changed', login: 'i18n-doc' },
    });
    expect(rec.details).toEqual({ from: 'en', to: 'uk' });
    doc = await loginAs(app, 'i18n-doc');
    expect((await api(doc).get('/api/auth/me').expect(200)).body.user.locale).toBe('uk');
  });

  it('шаблон: мовою лікаря, який першим відкрив картку; інший лікар бачить ту саму мову', async () => {
    const id = await analyzed('high');
    await api(doc).post(`/api/studies/${id}/lock`, { mode: 'open' }).expect(200);
    const first = (await api(doc).get(`/api/studies/${id}/review`).expect(200)).body;
    expect(first.templateLang).toBe('uk');
    expect(first.conclusionTemplate).toContain('Ймовірні ознаки: плевральний випіт');
    const other = (await api(admin).get(`/api/studies/${id}/review`).expect(200)).body;
    expect(other.templateLang).toBe('uk');
    expect(other.conclusionTemplate).toBe(first.conclusionTemplate);
    await api(doc).post(`/api/studies/${id}/review/confirm`, {}).expect(200);
  });
});

describe('RESULTS_LANG: DICOM SR', () => {
  const lastSr = async (n: number) => {
    const end = Date.now() + 15_000;
    while (inference.srs.length < n && Date.now() < end) await sleep(100);
    return inference.srs.at(-1)!;
  };

  it('за замовчуванням en, з RESULTS_LANG=uk: українською; у підключеннях показано', async () => {
    const before = inference.srs.length;
    const id = await analyzed('high');
    await api(admin).post(`/api/studies/${id}/lock`, { mode: 'open' }).expect(200);
    await api(admin).post(`/api/studies/${id}/review/confirm`, {}).expect(200);
    const en = await lastSr(before + 1);
    expect(en).toMatchObject({ lang: 'en' });
    expect(String(en.triage)).toMatch(/^Priority \(score/);
    expect((await api(admin).get('/api/admin/connections').expect(200)).body.pacs.resultsLang).toBe('en');

    await app.close();
    app = await startApp({ RESULTS_LANG: 'uk' });
    admin = await loginAs(app, 'i18n-admin');
    const n = inference.srs.length;
    const id2 = await analyzed('high');
    await api(admin).post(`/api/studies/${id2}/lock`, { mode: 'open' }).expect(200);
    await api(admin).post(`/api/studies/${id2}/review/confirm`, {}).expect(200);
    const uk = await lastSr(n + 1);
    expect(uk).toMatchObject({ lang: 'uk' });
    expect(String(uk.triage)).toMatch(/^Першочергово \(бал/);
    expect((await api(admin).get('/api/admin/connections').expect(200)).body.pacs.resultsLang).toBe('uk');
    delete process.env.RESULTS_LANG;
  });
});
