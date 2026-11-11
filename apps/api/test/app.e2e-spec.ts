/**
 * e2e: Orthanc -> прийом -> черга -> аналіз -> БД -> REST / SSE.
 * Orthanc і сервіс моделі — моки (test/mocks.ts); PostgreSQL (БД mediscan_test) і Redis (db 15) — справжні з compose.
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
import { testEnv } from './env';
import { FakeInference, FakeOrthanc } from './mocks';

const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/15';
const ORTHANC_AUTH = `Basic ${Buffer.from('e2e:orthanc-secret').toString('base64')}`;

let orthanc: FakeOrthanc;
let inference: FakeInference;
let app: INestApplication;
const events: StudyEvent[] = [];

async function startApp(): Promise<INestApplication> {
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

beforeAll(async () => {
  const { testUrl } = testEnv();
  orthanc = await new FakeOrthanc(ORTHANC_AUTH).start();
  inference = await new FakeInference().start();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: testUrl,
    REDIS_URL,
    QUEUE_PREFIX: 'mediscan-e2e',
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'e2e',
    ORTHANC_PASSWORD: 'orthanc-secret',
    INFERENCE_URL: inference.url,
    PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
    ORTHANC_POLL_ENABLED: 'false',
    ANALYSIS_ATTEMPTS: '3',
    ANALYSIS_BACKOFF_MS: '50',
    OHIF_PUBLIC_URL: 'http://localhost:8043/ohif/viewer',
  });
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  redis.disconnect();
  app = await startApp();
  await prisma().$executeRawUnsafe(
    'TRUNCATE analyses, studies, patients, orthanc_cursor RESTART IDENTITY CASCADE; ALTER SEQUENCE patient_code_seq RESTART WITH 1',
  );
});

afterAll(async () => {
  await app?.close();
  orthanc?.server.close();
  inference?.server.close();
});

describe('потік Orthanc -> аналіз -> робочий список', () => {
  let a1: string, b1: string, a2: string;

  it('приймає нові дослідження, аналізує і сортує за ризиком', async () => {
    a1 = orthanc.addStudy({ patientId: 'PATIENT-A', scenario: 'high', date: '20261101', view: 'AP' }).uid;
    b1 = orthanc.addStudy({ patientId: 'PATIENT-B', scenario: 'low', date: '20261102' }).uid;
    a2 = orthanc.addStudy({ patientId: 'PATIENT-A', scenario: 'high', date: '20261105', view: 'PA' }).uid;
    await poll();
    expect(await prisma().study.count()).toBe(3);
    expect(events.filter((e) => e.type === 'study.received')).toHaveLength(3);
    await settled();
    expect(events.filter((e) => e.type === 'study.analyzed')).toHaveLength(3);

    const res = await request(app.getHttpServer()).get('/api/studies').expect(200);
    expect(res.body.total).toBe(3);
    const rows = res.body.items as {
      numberLabel: string;
      patientCode: string;
      risk: string;
      riskLabel: string;
      findings: { name_uk: string }[];
      status: string;
    }[];
    expect(rows.map((r) => [r.numberLabel, r.risk])).toEqual([
      ['№0003', 'high'], // A2: review + плевральний випіт «ймовірно»; новіший за A1
      ['№0001', 'high'],
      ['№0002', 'low'], // deferrable
    ]);
    expect(rows[0].riskLabel).toBe('Першочергово');
    expect(rows[0].findings.map((f) => f.name_uk)).toEqual(['Плевральний випіт']); // пристрої — не знахідка
    expect(rows[0].patientCode).toBe(rows[1].patientCode);
    expect(rows[2].patientCode).not.toBe(rows[0].patientCode);
    expect(rows.every((r) => r.status === 'done')).toBe(true);
  });

  it('картка: висновок UA, текст моделі, попередній знімок і динаміка', async () => {
    const study = await prisma().study.findUniqueOrThrow({ where: { studyInstanceUid: a2 } });
    const d = (await request(app.getHttpServer()).get(`/api/studies/${study.id}`).expect(200)).body;
    expect(d.previous.numberLabel).toBe('№0001');
    expect(d.summaryUk.split('\n')[0]).toBe('Ймовірні ознаки: плевральний випіт.');
    expect(d.reportEn.text).toBe(
      'Small left pleural effusion.\nThere is no pleural effusion or pneumothorax.',
    );
    expect(d.reportEn.sentences).toEqual([
      'Small left pleural effusion.',
      'There is no pleural effusion or pneumothorax.',
    ]);
    // речення не видаляється, а позначається: заперечує «ймовірний» плевральний випіт
    expect(d.reportEn.flaggedSentences).toEqual([
      {
        index: 1,
        sentence: 'There is no pleural effusion or pneumothorax.',
        classes: ['Pleural Effusion'],
        classesUk: ['Плевральний випіт'],
        reason: 'contradicts_likely',
      },
    ]);
    // час DICOM — місцевий час лікарні (Europe/Kyiv, UTC+2 у листопаді): 10:03 -> 08:03 UTC
    expect(d.studyDate).toBe('2026-11-05T08:03:00.000Z');
    expect(d.viewPosition).toBe('PA');
    expect(d.analysis.viewPosition).toBe('PA');
    // AP -> PA: попередження, серце й середостіння не порівнюються
    expect(d.dynamics.warning).toBe(
      'Різні проєкції (AP/PA): порівняння розміру серця і середостіння некоректне',
    );
    expect(d.dynamics.previousView).toBe('AP');
    expect(d.dynamics.currentView).toBe('PA');
    const cardio = d.dynamics.rows.find((r: { name_en: string }) => r.name_en === 'Cardiomegaly');
    expect(cardio.label).toBe('not_comparable');
    expect(cardio.labelUk).toBe('не порівнюється');
    expect(d.analysis.modelVersion).toBe('run_test · 01234567');
    expect(d.analysis.predictions).toHaveLength(14);
    expect(d.dynamics.rows).toHaveLength(14);
    const eff = d.dynamics.rows.find((r: { name_en: string }) => r.name_en === 'Pleural Effusion');
    expect(eff.labelUk).toBe('без змін');
    expect(eff.delta).toBeCloseTo(0.05);
    const first = await prisma().study.findUniqueOrThrow({ where: { studyInstanceUid: a1 } });
    const d1 = (await request(app.getHttpServer()).get(`/api/studies/${first.id}`).expect(200)).body;
    expect(d1.previous).toBeNull();
    expect(d1.dynamics).toBeNull();
    expect(b1).toBeDefined();
  });

  it('у БД і відповідях немає PatientID та імені', async () => {
    const patients = await prisma().patient.findMany();
    expect(JSON.stringify(patients)).not.toMatch(/PATIENT-[AB]|ANON/);
    expect(patients.map((p) => p.code).sort()).toEqual(['П-0001', 'П-0002']);
    const study = await prisma().study.findUniqueOrThrow({ where: { studyInstanceUid: a2 } });
    const d = await request(app.getHttpServer()).get(`/api/studies/${study.id}`).expect(200);
    expect(d.text).not.toMatch(/PATIENT-[AB]|ANON/);
  });

  it('курсор: повторне опитування і рестарт нічого не задвоюють', async () => {
    await poll();
    expect(await prisma().study.count()).toBe(3);
    const cursor = await prisma().orthancCursor.findUniqueOrThrow({ where: { id: 1 } });
    expect(cursor.lastSeq).toBe(orthanc.changes.length);
    const analyzeCalls = inference.count('/v1/analyze-dicom');

    await app.close();
    app = await startApp();
    await poll();
    expect(await prisma().study.count()).toBe(3);
    expect(inference.count('/v1/analyze-dicom')).toBe(analyzeCalls);

    orthanc.addStudy({ patientId: 'PATIENT-C', scenario: 'unreliable' });
    await poll();
    await settled();
    expect(await prisma().study.count()).toBe(4);
    const main = (await request(app.getHttpServer()).get('/api/studies').expect(200)).body;
    const unrel = (await request(app.getHttpServer()).get('/api/studies?queue=unreliable').expect(200)).body;
    expect(main.total).toBe(3);
    expect(unrel.total).toBe(1);
    expect(unrel.items[0].status).toBe('unreliable');
    const d = (await request(app.getHttpServer()).get(`/api/studies/${unrel.items[0].id}`).expect(200)).body;
    expect(d.summaryUk).toContain(
      'Знімок ненадійний для автоматичного аналізу: Схоже, це не фронтальна проєкція.',
    );
  });

  it('відмова моделі (400) — помилка без повторів; збій 500 — повтор і успіх', async () => {
    orthanc.addStudy({ patientId: 'PATIENT-D', scenario: 'bad' });
    orthanc.addStudy({ patientId: 'PATIENT-E', scenario: 'flaky' });
    await poll();
    await settled();
    expect(inference.count('/v1/analyze-dicom', 'bad')).toBe(1);
    expect(inference.count('/v1/analyze-dicom', 'flaky')).toBe(2);
    const failed = await prisma().study.findFirstOrThrow({ where: { status: 'failed' } });
    expect(failed.error).toContain('Сервіс моделі відхилив знімок: Підтримуються лише рентгенограми');
    expect(events.some((e) => e.type === 'study.failed' && e.studyId === failed.id)).toBe(true);
    const list = (await request(app.getHttpServer()).get('/api/studies').expect(200)).body;
    const f = list.items.find((s: { id: string }) => s.id === failed.id);
    expect(f.statusLabel).toBe('Помилка');
  });

  it('deferrable, але патологія «ймовірно» -> «Переглянути»', async () => {
    const { uid } = orthanc.addStudy({ patientId: 'PATIENT-G', scenario: 'deferlikely' });
    await poll();
    await settled();
    const st = await prisma().study.findUniqueOrThrow({ where: { studyInstanceUid: uid } });
    const d = (await request(app.getHttpServer()).get(`/api/studies/${st.id}`).expect(200)).body;
    expect(d.triage.decision).toBe('deferrable');
    expect(d.risk).toBe('mid');
    expect(d.riskLabel).toBe('Переглянути');
  });

  it('PNG знімка й маски: кеш і ETag', async () => {
    const study = await prisma().study.findUniqueOrThrow({ where: { studyInstanceUid: a1 } });
    const before = inference.count('/v1/render');
    const r1 = await request(app.getHttpServer()).get(`/api/studies/${study.id}/image`).expect(200);
    expect(r1.headers['content-type']).toBe('image/png');
    expect(r1.headers['cache-control']).toBe('private, max-age=3600');
    await request(app.getHttpServer()).get(`/api/studies/${study.id}/image`).expect(200);
    expect(inference.count('/v1/render')).toBe(before + 1);
    await request(app.getHttpServer())
      .get(`/api/studies/${study.id}/image`)
      .set('If-None-Match', r1.headers.etag)
      .expect(304);
    await request(app.getHttpServer())
      .get(`/api/studies/${study.id}/heatmap?class=9`)
      .expect(200)
      .expect('Content-Type', 'image/png');
    await request(app.getHttpServer()).get(`/api/studies/${study.id}/heatmap?class=20`).expect(400);
  });

  it('OHIF, пошук, валідація', async () => {
    const study = await prisma().study.findUniqueOrThrow({ where: { studyInstanceUid: a1 } });
    const o = (await request(app.getHttpServer()).get(`/api/studies/${study.id}/ohif-url`).expect(200)).body;
    expect(o.url).toBe(`http://localhost:8043/ohif/viewer?StudyInstanceUIDs=${a1}`);

    const byNumber = (await request(app.getHttpServer()).get('/api/studies?search=%E2%84%960001').expect(200))
      .body;
    expect(byNumber.items.map((s: { numberLabel: string }) => s.numberLabel)).toContain('№0001');
    const byPatient = (
      await request(app.getHttpServer()).get(`/api/studies?search=${encodeURIComponent('П-0001')}`)
    ).body;
    expect(byPatient.items.every((s: { patientCode: string }) => s.patientCode === 'П-0001')).toBe(true);
    expect(byPatient.total).toBe(2);
    const high = (await request(app.getHttpServer()).get('/api/studies?risk=high').expect(200)).body;
    expect(high.items.every((s: { risk: string }) => s.risk === 'high')).toBe(true);

    const sum = (await request(app.getHttpServer()).get('/api/studies/summary').expect(200)).body;
    const main = (await request(app.getHttpServer()).get('/api/studies').expect(200)).body;
    const unrel = (await request(app.getHttpServer()).get('/api/studies?queue=unreliable').expect(200)).body;
    expect(sum.main).toBe(main.total);
    expect(sum.unreliable).toBe(unrel.total);
    expect(sum.byRisk.high).toBe(high.total);
    expect(sum.failed).toBe(1);
    expect(sum.last24h).toBe(main.total + unrel.total);

    await request(app.getHttpServer()).get('/api/studies?risk=extreme').expect(400);
    await request(app.getHttpServer()).get('/api/studies/not-a-uuid').expect(400);
    await request(app.getHttpServer()).get('/api/studies/00000000-0000-4000-8000-000000000000').expect(404);
  });

  it('SSE: подія study.received приходить у потік /api/events', async () => {
    const server = app.getHttpServer();
    const { port } = server.address();
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, { signal: ctrl.signal });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    orthanc.addStudy({ patientId: 'PATIENT-F', scenario: 'low' });
    await poll();
    let text = '';
    const dec = new TextDecoder();
    while (!text.includes('event: study.received')) {
      const { value, done } = await reader.read();
      if (done) break;
      text += dec.decode(value);
    }
    ctrl.abort();
    expect(text).toMatch(
      /event: study\.received\n(id: \d+\n)?data: \{"type":"study\.received","studyId":"[0-9a-f-]+"/,
    );
    await settled();
  });

  it('health: ok, а без моделі — 503 degraded', async () => {
    const ok = (await request(app.getHttpServer()).get('/api/health').expect(200)).body;
    expect(ok.status).toBe('ok');
    expect(ok.inference.modelVersion).toBe('run_test · 01234567');
    inference.down = true;
    // кеш modelInfo 60 с: health бере його, тож перевіряємо через новий застосунок
    await app.close();
    app = await startApp();
    const bad = (await request(app.getHttpServer()).get('/api/health').expect(503)).body;
    expect(bad.status).toBe('degraded');
    expect(bad.inference.ok).toBe(false);
    expect(bad.db.ok && bad.redis.ok && bad.orthanc.ok).toBe(true);
    inference.down = false;
  });
});
