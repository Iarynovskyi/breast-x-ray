import assert from 'node:assert/strict';
import { test } from 'node:test';

import { reportLines } from './demo-check-report.mjs';

const counts = (hit, miss, fa) => ({ hit, miss, false_alarm: fa, false_alarm_likely: 0 });
const FIXTURE = {
  available: true,
  uniqueImages: 3,
  studiesTotal: 5,
  sorting: { pathologyDeferred: 1, pathologyReview: 1, normalDeferred: 1, normalReview: 0 },
  total: counts(2, 1, 3),
  totalLikely: counts(1, 2, 0),
  skipped: 0,
  studies: [
    {
      numberLabel: '№0007',
      duplicates: 2,
      file: '00000001_000.png',
      labels: ['Infiltration'],
      risk: 'mid',
      unreliable: false,
      analyzed: true,
      unmapped: [],
      rows: [
        {
          name_en: 'Lung Opacity',
          approximate: true,
          truth: true,
          level: 'possible',
          probability: 0.4,
          outcome: 'hit',
        },
      ],
    },
  ],
};

test('заголовок: унікальні знімки і дослідження; дублікати позначено', () => {
  const lines = reportLines(FIXTURE);
  assert.equal(lines[0], 'Мітки NIH проти моделі: унікальних знімків: 3 (досліджень: 5)');
  assert.ok(lines.some((l) => l.includes('№0007 (ще 2× раніше)')));
});

test('сортування: головний блок з таблицею 2×2 і пропусками', () => {
  const text = reportLines(FIXTURE).join('\n');
  assert.ok(text.indexOf('Сортування') < text.indexOf('По знімках'));
  assert.match(text, /пропущено патологій: 1 з 2 \(50%\); відкладено норм: 1 з 1 \(100%\)/);
});

test('Infiltration ↔ Lung Opacity з приміткою; два підсумки', () => {
  const text = reportLines(FIXTURE).join('\n');
  assert.match(text, /Lung Opacity ≈ Infiltration/);
  assert.match(text, /Підсумок за рівнем показу[^\n]*\n  влучання: 2 {3}пропуски: 1/);
  assert.match(text, /Підсумок лише «ймовірно»:\n  влучання: 1 {3}пропуски: 2/);
  assert.match(text, /docs\/thesis\/testing\.md/);
});
