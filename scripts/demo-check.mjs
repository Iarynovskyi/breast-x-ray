#!/usr/bin/env node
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
  fail('Немає .env або .env.demo, спершу pnpm demo');
const env = parseEnv(join(ROOT, '.env'));
const demo = parseEnv(join(ROOT, '.env.demo'));
const target = webTarget(ROOT, env);
if (process.env.DEMO_BASE_URL) target.base = process.env.DEMO_BASE_URL;

import { printReport } from './lib/demo-check-report.mjs';

const s = await login(target, demo.DEMO_DOCTOR_LOGIN || 'doctor', demo.DEMO_DOCTOR_PASSWORD).catch((e) =>
  fail(
    `${describeError(target, e)}\n  Чи запущено стек (docker compose ps) і чи створено демо-користувачів (pnpm demo)?`,
  ),
);
try {
  const r = await s.get('/api/demo/nih-check');
  if (!r.available) fail(`Немає файлу міток NIH (${r.file}): надішліть знімки симулятором (pnpm demo)`);
  if (!r.studies.length)
    fail('Жодне дослідження з файлу міток не знайдено в системі (дані скинуто?). Запустіть pnpm demo');
  printReport(r, ALL);
} finally {
  await s.logout();
}
