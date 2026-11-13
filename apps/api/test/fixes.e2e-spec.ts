/**
 * e2e виправлень після ручної перевірки (13.11.2026): правило рівнів в API (і ризик за ним), перерахунок старих
 * аналізів, позначка «низька точність моделі», перевірка на мітках NIH (pnpm demo:check, панель DEMO_SHOW_TRUTH),
 * пошук за номером з нормалізацією і частковими збігами.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';

import { LevelsBackfill, LEVEL_RULE_VERSION } from '../src/analysis/levels.backfill';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { OrthancPoller } from '../src/orthanc/orthanc.poller';
import { PrismaService } from '../src/prisma/prisma.service';
import { type Client, ensureUser, loginAs } from './auth-helpers';
import { dbAs, resetTables } from './db';
import { testEnv } from './env';
import { FakeInference, FakeOrthanc } from './mocks';

const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/15';

let orthanc: FakeOrthanc;
let inference: FakeInference;
let app: INestApplication;
let doc: Client;
let tech: Client;
let truthDir: string;

const prisma = () => app.get(PrismaService);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = (c: Client, p: string) => request(app.getHttpServer()).get(p).set('Cookie', c.cookie);

async function settled() {
  const end = Date.now() + 20_000;
  for (;;) {
    const rows = await prisma().study.findMany({ select: { status: true } });
    if (rows.length && rows.every((r) => r.status !== 'received' && r.status !== 'analyzing')) return;
    if (Date.now() > end) throw new Error('аналіз не завершився');
    await sleep(100);
  }
}

/** Дослідження за сценарієм мок-моделі: id, номер, UID, код пацієнта. */
const S: Record<string, { id: string; number: number; uid: string; code: string }> = {};
type Pred = {
  name_en: string;
  level: string;
  model_level?: string | null;
  low_accuracy?: boolean;
  test_auroc?: number | null;
};

beforeAll(async () => {
  const { appUrl } = testEnv();
  truthDir = mkdtempSync(join(tmpdir(), 'mediscan-truth-'));
  orthanc = await new FakeOrthanc(`Basic ${Buffer.from('e2e:orthanc-secret').toString('base64')}`).start();
  inference = await new FakeInference().start();
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  redis.disconnect();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: appUrl,
    REDIS_URL,
    QUEUE_PREFIX: 'mediscan-e2e-fix',
    ORTHANC_URL: orthanc.url,
    ORTHANC_USER: 'e2e',
    ORTHANC_PASSWORD: 'orthanc-secret',
    INFERENCE_URL: inference.url,
    PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
    ORTHANC_POLL_ENABLED: 'false',
    ANALYSIS_BACKOFF_MS: '50',
    RESULTS_TO_PACS: 'off',
    DEMO_SHOW_TRUTH: 'true',
    DEMO_TRUTH_FILE: join(truthDir, 'nih_truth.jsonl'),
  });
  await resetTables(
    'TRUNCATE uploads, pacs_exports, review_verdicts, reviews, analyses, studies, patients, orthanc_cursor, app_settings RESTART IDENTITY CASCADE; ALTER SEQUENCE patient_code_seq RESTART WITH 1',
  );
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  await ensureUser(app, 'fx-doc', ['doctor']);
  await ensureUser(app, 'fx-tech', ['technician']);
  [doc, tech] = await Promise.all(['fx-doc', 'fx-tech'].map((l) => loginAs(app, l)));

  const uids: Record<string, string> = {};
  for (const sc of ['modellikely', 'high', 'low'] as const) {
    uids[sc] = orthanc.addStudy({ patientId: `FIX-${sc}`, scenario: sc }).uid;
    await app.get(OrthancPoller).pollOnce(); // по черзі: номери 1, 2, 3 і коди П-0001…П-0003 у цьому порядку
    await settled();
  }
  for (const s of await prisma().study.findMany({ include: { patient: true } })) {
    const sc = Object.keys(uids).find((k) => uids[k] === s.studyInstanceUid)!;
    S[sc] = { id: s.id, number: s.number, uid: s.studyInstanceUid, code: s.patient.code };
  }
}, 60_000);

afterAll(async () => {
  await app?.close();
  orthanc?.server.close();
  inference?.server.close();
  rmSync(truthDir, { recursive: true, force: true });
});

describe('рівні станів — правило API', () => {
  it('модель «ймовірно» при 42 % -> API «можливо»; рівень моделі — у model_level; ризик не «першочергово»', async () => {
    const d = (await get(doc, `/api/studies/${S.modellikely.id}`).expect(200)).body;
    const at = (d.analysis.predictions as Pred[]).find((p) => p.name_en === 'Atelectasis')!;
    expect(at).toMatchObject({ level: 'possible', model_level: 'likely' });
    expect(d.risk).toBe('mid');
    // збережено в БД так само (ризик для сортування рахується з рівнів API)
    const a = await prisma().analysis.findFirst({ where: { studyId: S.modellikely.id } });
    expect((a!.predictions as unknown as Pred[]).find((p) => p.name_en === 'Atelectasis')).toMatchObject({
      level: 'possible',
      model_level: 'likely',
    });
    // висновок-шаблон іде за тими самими рівнями
    expect(d.summaryUk).toContain('Можливі ознаки: ателектаз');
  });

  it('патологія ≥ 50 % — «ймовірно» і «першочергово»', async () => {
    const d = (await get(doc, `/api/studies/${S.high.id}`).expect(200)).body;
    expect((d.analysis.predictions as Pred[]).find((p) => p.name_en === 'Pleural Effusion')?.level).toBe(
      'likely',
    );
    expect(d.risk).toBe('high');
  });

  it('перерахунок старих аналізів при зміні правила: ризик і model_level, один раз', async () => {
    const su = dbAs('superuser');
    try {
      // як було до виправлення: рівень моделі в level, без model_level, ризик «першочергово»
      const a = await su.analysis.findFirstOrThrow({ where: { studyId: S.modellikely.id } });
      const old = (a.predictions as unknown as Pred[]).map(({ model_level, ...p }) => ({
        ...p,
        level: model_level ?? p.level,
      }));
      await su.analysis.update({ where: { id: a.id }, data: { predictions: old } });
      await su.study.update({ where: { id: S.modellikely.id }, data: { risk: 'high', sortRank: 1 } });
      await su.appSetting.deleteMany({ where: { key: 'level_rule_version' } });
    } finally {
      await su.$disconnect();
    }
    const backfill = app.get(LevelsBackfill);
    expect(await backfill.run()).toBe(1);
    const s = await prisma().study.findUniqueOrThrow({
      where: { id: S.modellikely.id },
      include: { analysis: true },
    });
    expect(s.risk).toBe('mid');
    expect(s.sortRank).toBe(2);
    expect(
      (s.analysis!.predictions as unknown as Pred[]).find((p) => p.name_en === 'Atelectasis'),
    ).toMatchObject({
      level: 'possible',
      model_level: 'likely',
    });
    const mark = await prisma().appSetting.findUnique({ where: { key: 'level_rule_version' } });
    expect(mark?.value).toBe(LEVEL_RULE_VERSION);
    expect(await backfill.run()).toBeNull(); // уже перераховано
  });
});

describe('«низька точність моделі»', () => {
  it('стани з test AUROC < 0.75 позначені в картці, з підказкою', async () => {
    const d = (await get(doc, `/api/studies/${S.high.id}`).expect(200)).body;
    const by = new Map((d.analysis.predictions as Pred[]).map((p) => [p.name_en, p]));
    expect(by.get('Lung Opacity')).toMatchObject({ low_accuracy: true, test_auroc: 0.6898 });
    expect(by.get('Pneumonia')?.low_accuracy).toBe(true);
    expect(by.get('Atelectasis')).toMatchObject({ low_accuracy: false, test_auroc: 0.7817 });
    expect(by.get('Fracture')).toMatchObject({ low_accuracy: false, test_auroc: null });
    expect(d.analysis.lowAccuracyHint).toMatch(/AUROC.*0,75/);
  });

  it('«Про систему»: правило рівнів і перелік станів з низькою точністю', async () => {
    const a = (await get(tech, '/api/about').expect(200)).body;
    expect(a.levelRule).toContain('50 %');
    expect(a.lowAccuracy).toMatchObject({
      auroc: 0.75,
      classes: ['Enlarged Cardiomediastinum', 'Lung Opacity', 'Pneumonia'],
    });
  });
});

describe('перевірка на мітках NIH', () => {
  beforeAll(() => {
    const rec = (uid: string, file: string, labels: string[]) =>
      JSON.stringify({ study_instance_uid: uid, file, labels, view: 'PA', followup: 0, sent_at: 'x' });
    writeFileSync(
      join(truthDir, 'nih_truth.jsonl'),
      [
        rec(S.modellikely.uid, '00000001_000.png', ['Atelectasis', 'Infiltration']),
        '{битий рядок',
        rec(S.high.uid, '00000002_000.png', ['Effusion']),
        rec(S.low.uid, '00000003_000.png', ['Pneumothorax']),
        rec('1.2.3.not.in.db', '00000004_000.png', ['Edema']),
      ].join('\n'),
    );
  });

  it('GET /api/demo/nih-check: по кожному дослідженню й підсумок (лише патології)', async () => {
    const r = (await get(doc, '/api/demo/nih-check').expect(200)).body;
    expect(r).toMatchObject({ available: true, records: 4, skipped: 0 });
    expect(r.studies.map((s: { file: string }) => s.file)).toEqual([
      '00000001_000.png',
      '00000002_000.png',
      '00000003_000.png',
    ]);
    // ателектаз «можливо» + мітка -> влучання; випіт «ймовірно» + мітка -> влучання; пневмоторакс 5 % -> пропуск
    expect(r.total).toEqual({ hit: 2, miss: 1, false_alarm: 0, false_alarm_likely: 0 });
    expect(r.studies[0].unmapped).toEqual(['Infiltration']);
    const low = r.studies[2].rows.find((x: { name_en: string }) => x.name_en === 'No Finding');
    expect(low).toMatchObject({ level: 'likely', truth: false, outcome: 'false_alarm' }); // показано, не в підсумку
    expect(JSON.stringify(r)).not.toContain('FIX-'); // PatientID не віддається
  });

  it('лаборанту — 403', async () => {
    await get(tech, '/api/demo/nih-check').expect(403);
  });

  it('DEMO_SHOW_TRUTH=true — панель у картці лише для знімків із файлу', async () => {
    const d = (await get(doc, `/api/studies/${S.high.id}`).expect(200)).body;
    expect(d.demoTruth).toMatchObject({ file: '00000002_000.png', labels: ['Effusion'], counts: { hit: 1 } });
    writeFileSync(join(truthDir, 'nih_truth.jsonl'), ''); // файл змінився — перечитується
    expect((await get(doc, `/api/studies/${S.high.id}`).expect(200)).body.demoTruth).toBeNull();
  });
});

describe('пошук за номером', () => {
  const search = async (q: string) =>
    (
      (await get(doc, `/api/studies?search=${encodeURIComponent(q)}`).expect(200)).body.items as {
        id: string;
      }[]
    )
      .map((i) => i.id)
      .sort();
  const ids = (...k: string[]) => k.map((x) => S[x].id).sort();

  it('номер дослідження: з «№» чи без, з нулями чи без, пробіли', async () => {
    const n = S.high.number; // 2
    for (const q of [`${n}`, `000${n}`, `№000${n}`, `№ ${n}`, ` 000${n} `])
      expect(await search(q)).toEqual(ids('high'));
  });

  it('код пацієнта: П / п / P / p, з дефісом, тире чи без, з «№»', async () => {
    const digits = S.low.code.slice(2); // «0003»
    const core = String(Number(digits));
    for (const q of [
      `П-${digits}`,
      `п${core}`,
      `P-${core}`,
      `p${digits}`,
      `П–${core}`,
      `P —${digits}`,
      `№П-${digits}`,
    ])
      expect(await search(q)).toEqual(ids('low'));
  });

  it('часткові збіги: «0» з нулем — усі №0xxx; не номер — порожньо', async () => {
    expect(await search('0')).toEqual(ids('modellikely', 'high', 'low'));
    expect(await search('00')).toEqual(ids('modellikely', 'high', 'low'));
    expect(await search('П-')).toEqual([]);
    expect(await search('Іваненко')).toEqual([]);
  });
});
