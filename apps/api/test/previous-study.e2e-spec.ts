import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { IngestService } from '../src/studies/ingest.service';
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

const prisma = () => app.get(PrismaService);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = (c: Client, p: string) => request(app.getHttpServer()).get(p).set('Cookie', c.cookie);

const jpeg = (scenario: string) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`JFIF SCN:${scenario}:END`)]);

async function settled() {
  const end = Date.now() + 20_000;
  for (;;) {
    const rows = await prisma().study.findMany({ select: { status: true } });
    if (rows.length && rows.every((r) => r.status !== 'received' && r.status !== 'analyzing')) return;
    if (Date.now() > end) throw new Error('аналіз не завершився');
    await sleep(100);
  }
}

async function sendPhoto(scenario: string, patientCode?: string) {
  let r = request(app.getHttpServer())
    .post('/api/uploads')
    .set('Cookie', tech.cookie)
    .set('X-CSRF-Token', tech.csrf)
    .field('device', 'mobile')
    .field('view', 'auto');
  if (patientCode) r = r.field('patientCode', patientCode);
  const res = await r.attach('files', jpeg(scenario), 'photo.jpg').expect(201);
  await app.get(OrthancPoller).pollOnce();
  await settled();
  const uploadId = res.body.items[0].upload.id as string;
  const u = await prisma().upload.findUniqueOrThrow({ where: { id: uploadId }, include: { patient: true } });
  await sleep(20);
  return { uploadId, studyId: u.studyId!, patientCode: u.patient.code };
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
    QUEUE_PREFIX: 'mediscan-e2e-phone',
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'e2e',
    ORTHANC_PASSWORD: 'orthanc-secret',
    INFERENCE_URL: inference.url,
    PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
    ORTHANC_POLL_ENABLED: 'false',
    ANALYSIS_BACKOFF_MS: '50',
    RESULTS_TO_PACS: 'off',
    PUBLIC_URL: 'https://192.168.1.20:8080',
  });
  await resetTables(
    'TRUNCATE uploads, pacs_exports, review_verdicts, reviews, analyses, studies, patients, orthanc_cursor, app_settings RESTART IDENTITY CASCADE; ALTER SEQUENCE patient_code_seq RESTART WITH 1',
  );
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  await ensureUser(app, 'ph-doc', ['doctor']);
  await ensureUser(app, 'ph-tech', ['technician']);
  [doc, tech] = await Promise.all(['ph-doc', 'ph-tech'].map((l) => loginAs(app, l)));
}, 90_000);

afterAll(async () => {
  await app?.close();
  orthanc?.server.close();
  inference?.server.close();
});

describe('динаміка ігнорує ненадійний знімок', () => {
  const S: Record<string, string> = {};
  let code = '';

  beforeAll(async () => {
    const first = await sendPhoto('low');
    code = first.patientCode;
    S.first = first.studyId;
    S.selfie = (await sendPhoto('unreliable', code)).studyId;
    S.xray = (await sendPhoto('high', code)).studyId;
  });

  it('селфі ненадійне: без результатів у картці, причина окремим полем для /m', async () => {
    const d = (await get(doc, `/api/studies/${S.selfie}`).expect(200)).body;
    expect(d.status).toBe('unreliable');
    const up = (await get(tech, '/api/uploads?device=mobile').expect(200)).body as {
      studyId: string;
      stage: string;
      stageReason: { code: string } | null;
      viewCode: string;
    }[];
    const selfie = up.find((u) => u.studyId === S.selfie)!;
    expect(selfie).toMatchObject({
      stage: 'unreliable',
      stageReason: { code: 'not_frontal' },
      viewCode: 'unknown',
    });
    const ok = up.find((u) => u.studyId === S.xray)!;
    expect(ok.stageReason).toBeNull();
    expect(ok.viewCode).toBe('frontal_auto');
  });

  it('новий рентген порівнюється з першим надійним знімком, а не з селфі', async () => {
    const d = (await get(doc, `/api/studies/${S.xray}`).expect(200)).body;
    expect(d.previous.id).toBe(S.first);
    expect(d.dynamics).not.toBeNull();
    expect(d.dynamics.previousUnreliable).toBe(false);
    const first = (await get(doc, `/api/studies/${S.first}`).expect(200)).body;
    const effPrev = first.analysis.predictions.find(
      (p: { name_en: string }) => p.name_en === 'Pleural Effusion',
    );
    const row = d.dynamics.rows.find((r: { name_en: string }) => r.name_en === 'Pleural Effusion');
    expect(row.previous).toBeCloseTo(effPrev.probability, 6);
    expect(d.viewCode).toBe('frontal_auto');
  });

  it('hasPrevious у списку за тим самим правилом', async () => {
    const list = (await get(doc, '/api/studies?pageSize=100').expect(200)).body.items as {
      id: string;
      hasPrevious: boolean;
      viewCode: string;
    }[];
    const by = new Map(list.map((i) => [i.id, i]));
    expect(by.get(S.first)!.hasPrevious).toBe(false);
    expect(by.get(S.xray)!.hasPrevious).toBe(true);
    const selfie = await prisma().study.findUniqueOrThrow({ where: { id: S.selfie } });
    expect(selfie.previousStudyId).toBe(S.first);
  });

  it('лише селфі раніше: попереднього немає', async () => {
    const selfie = await sendPhoto('unreliable');
    const x = await sendPhoto('high', selfie.patientCode);
    const d = (await get(doc, `/api/studies/${x.studyId}`).expect(200)).body;
    expect(d.previous).toBeNull();
    expect(d.dynamics).toBeNull();
    expect(d.hasPrevious).toBe(false);
  });

  it("старий зв'язок на ненадійний знімок виправляється при старті (PreviousBackfill)", async () => {
    await prisma().study.update({ where: { id: S.xray }, data: { previousStudyId: S.selfie } });
    const stale = (await get(doc, `/api/studies/${S.xray}`).expect(200)).body;
    expect(stale.dynamics).toBeNull();
    expect(await app.get(IngestService).relinkAllPrevious()).toBeGreaterThanOrEqual(1);
    const d = (await get(doc, `/api/studies/${S.xray}`).expect(200)).body;
    expect(d.previous.id).toBe(S.first);
  });
});

describe('«Про систему»: правило ризику з констант', () => {
  it('рівні з правилом «Без патологій» і ризик з критичними станами та межею 70 %', async () => {
    const a = (await get(doc, '/api/about').expect(200)).body;
    expect(a.rules.level).toMatchObject({ likelyMin: 0.5, noFindingCapped: true });
    expect(a.rules.risk).toEqual({
      critical: ['Pneumothorax', 'Pleural Effusion', 'Edema'],
      highProbability: 0.7,
      nonPathology: ['No Finding', 'Support Devices'],
      generalSigns: ['Lung Opacity', 'Enlarged Cardiomediastinum'],
    });
  });
});
