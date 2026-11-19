#!/usr/bin/env node
/**
 * Перевірка демо на мітках NIH:  pnpm demo:check [-- --all]
 *
 * Симулятор (pnpm demo) записує поза git відповідність StudyInstanceUID -> файл NIH і його «Finding Labels»
 * (demo-truth/nih_truth.jsonl). Скрипт бере з api порівняння рівнів моделі з мітками NIH по 10 спільних станах і
 * друкує по кожному дослідженню влучання / пропуски / хибні тривоги та підсумок. Порівняння рахує api
 * (GET /api/demo/nih-check; рівні — за правилом api): скрипт лише друкує.
 *
 * Вхід — лікар з .env.demo. --all — показувати й стани без розбіжностей («малоймовірно» і без мітки).
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { login, parseEnv } from './lib/env.mjs';
import { describeError, webTarget } from './lib/http.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ALL = process.argv.includes('--all');
const fail = (s) => {
  console.error(`✖ ${s}`);
  process.exit(1);
};
if (!existsSync(join(ROOT, '.env')) || !existsSync(join(ROOT, '.env.demo')))
  fail('Немає .env або .env.demo — спершу pnpm demo');
const env = parseEnv(join(ROOT, '.env'));
const demo = parseEnv(join(ROOT, '.env.demo'));
// з сертифікатом в infra/tls/ — https://localhost з довірою саме до нього (scripts/lib/http.mjs)
const target = webTarget(ROOT, env);
if (process.env.DEMO_BASE_URL) target.base = process.env.DEMO_BASE_URL;

const LEVEL = { likely: 'ймовірно', possible: 'можливо', unlikely: 'малоймовірно' };
const MARK = { hit: '✓ влучання', miss: '✗ пропуск', false_alarm: '⚠ хибна тривога', negative: '·' };

const s = await login(target, demo.DEMO_DOCTOR_LOGIN || 'doctor', demo.DEMO_DOCTOR_PASSWORD).catch((e) =>
  fail(
    `${describeError(target, e)}\n  Чи запущено стек (docker compose ps) і чи створено демо-користувачів (pnpm demo)?`,
  ),
);
try {
  const r = await s.get('/api/demo/nih-check');
  if (!r.available) fail(`Немає файлу міток NIH (${r.file}): надішліть знімки симулятором — pnpm demo`);
  if (!r.studies.length)
    fail('Жодне дослідження з файлу міток не знайдено в системі (дані скинуто?) — pnpm demo');
  console.log(
    `Мітки NIH проти рівнів моделі: ${r.studies.length} досліджень (записів у файлі: ${r.records})`,
  );
  console.log(
    'Модель «виявила» = «можливо» або «ймовірно». «Без патологій» показано, але в підсумок не входить.\n',
  );
  for (const st of r.studies) {
    const head = `${st.numberLabel}  ${st.file}  NIH: ${st.labels.join(' | ')}`;
    if (!st.analyzed) {
      console.log(`${head}\n    (ще не проаналізовано: ${st.status})\n`);
      continue;
    }
    console.log(head);
    for (const row of st.rows) {
      if (!ALL && row.outcome === 'negative') continue;
      const name = `${row.name_uk} (${row.name_en})`.padEnd(46);
      const lvl = `${LEVEL[row.level]} ${Math.round(row.probability * 100)}%`.padEnd(18);
      console.log(`    ${name} ${lvl} ${row.truth ? 'є в NIH ' : 'немає   '} ${MARK[row.outcome]}`);
    }
    if (st.unmapped.length) console.log(`    мітки NIH поза 14 станами моделі: ${st.unmapped.join(', ')}`);
    const c = st.counts;
    console.log(`    разом: влучань ${c.hit}, пропусків ${c.miss}, хибних тривог ${c.false_alarm}\n`);
  }
  const t = r.total;
  const sens = t.hit + t.miss ? Math.round((100 * t.hit) / (t.hit + t.miss)) : null;
  console.log('Підсумок (патології, 9 спільних станів без «Без патологій»):');
  console.log(`  влучання:       ${t.hit}`);
  console.log(`  пропуски:       ${t.miss}${sens !== null ? `   (знайдено ${sens}% міток NIH)` : ''}`);
  console.log(`  хибні тривоги:  ${t.false_alarm}   (з них «ймовірно»: ${t.false_alarm_likely})`);
  if (r.skipped) console.log(`  не проаналізовано: ${r.skipped}`);
  console.log(
    '\nМітки NIH видобуто з текстів звітів автоматично (шумні); Infiltration, Emphysema, Fibrosis, Hernia моделлю не\n' +
      'оцінюються. Це ілюстрація для демо, а не метрика якості (метрики — «Про систему»).',
  );
} finally {
  await s.logout();
}
