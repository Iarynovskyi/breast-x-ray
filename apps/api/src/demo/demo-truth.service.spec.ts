import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Prediction } from '../common/types';
import type { AppConfig } from '../config/config';
import type { PrismaService } from '../prisma/prisma.service';
import { DemoTruthService } from './demo-truth.service';

const preds: Prediction[] = [
  {
    id: 9,
    name_en: 'Pleural Effusion',
    name_uk: 'Випіт',
    probability: 0.8,
    threshold: 0.3,
    is_detected: true,
    level: null,
  },
];

describe('DemoTruthService', () => {
  let dir: string;
  const file = () => join(dir, 'nih_truth.jsonl');
  const make = (show: boolean) =>
    new DemoTruthService(
      { DEMO_SHOW_TRUTH: show, DEMO_TRUTH_FILE: file() } as AppConfig,
      {} as PrismaService,
    );

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'truth-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('за замовчуванням (DEMO_SHOW_TRUTH=false) панелі немає', () => {
    writeFileSync(file(), '{"study_instance_uid":"1.2","file":"a.png","labels":["Effusion"]}\n');
    expect(make(false).forCard('1.2', preds)).toBeNull();
    expect(make(true).forCard('1.2', preds)).toMatchObject({ file: 'a.png', counts: { hit: 1 } });
  });

  it('немає файлу — немає панелі й check() каже available: false', async () => {
    const s = make(true);
    expect(s.records()).toBeNull();
    expect(s.forCard('1.2', preds)).toBeNull();
    expect(await s.check()).toMatchObject({ available: false, studies: [] });
  });

  it('без результатів моделі — немає панелі', () => {
    writeFileSync(file(), '{"study_instance_uid":"1.2","file":"a.png","labels":["Effusion"]}\n');
    expect(make(true).forCard('1.2', null)).toBeNull();
    expect(make(true).forCard('1.3', preds)).toBeNull();
  });
});
