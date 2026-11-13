#!/usr/bin/env node
/**
 * Компактна тека демо-знімків NIH ChestX-ray14 для перенесення на інший комп'ютер (напр. Mac):
 *
 *   pnpm demo:pack --out <тека> [--count 200] [--source <тека NIH>] [--seed 2026]
 *
 * Бере ~200 фронтальних (PA / AP) знімків: пацієнти з кількома знімками (по 2 на пацієнта — для порівняння з
 * попереднім), приблизно навпіл з мітками NIH і «No Finding». Копіює їх у <тека>/images/ і пише
 * <тека>/Data_Entry_2017.csv лише з цими рядками (той самий формат, що й оригінал), README.txt і manifest.json.
 * На іншому комп'ютері: DEMO_NIH_DIR=<тека> у .env.demo -> pnpm demo (симулятор знайде CSV поруч зі знімками).
 *
 * Джерело — DEMO_NIH_DIR з .env.demo або --source. Лише NIH (відкритий набір); знімки MIMIC / CheXpert — ніколи.
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync as copy,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseEnv } from './lib/env.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CSV = 'Data_Entry_2017.csv';
const fail = (s) => {
  console.error(`✖ ${s}`);
  process.exit(1);
};

function args() {
  const a = process.argv.slice(2).filter((x) => x !== '--');
  const get = (k, d) => {
    const i = a.indexOf(k);
    return i >= 0 && a[i + 1] ? a[i + 1] : d;
  };
  return {
    out: get('--out'),
    count: Number(get('--count', '200')),
    source: get('--source'),
    seed: Number(get('--seed', '2026')),
  };
}

/** Детермінований генератор (mulberry32) — однаковий вибір на будь-якій машині. */
function rng(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Ім'я файлу -> шлях: NIH лежить як images_XXX/images/*.png (або плоска тека). */
function findImages(source) {
  const out = new Map();
  const walk = (dir, depth) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory() && depth < 3) walk(p, depth + 1);
      else if (e.isFile() && /\.png$/i.test(e.name) && !out.has(e.name)) out.set(e.name, p);
    }
  };
  walk(source, 0);
  return out;
}

const opt = args();
if (!opt.out) fail('Задайте теку: pnpm demo:pack --out <тека> [--count 200]');
if (!Number.isInteger(opt.count) || opt.count < 2 || opt.count > 5000) fail('--count: від 2 до 5000');
let source = opt.source;
if (!source && existsSync(join(ROOT, '.env.demo'))) source = parseEnv(join(ROOT, '.env.demo')).DEMO_NIH_DIR;
if (!source || !existsSync(join(source, CSV)))
  fail(`Немає ${CSV} у теці NIH (${source || 'не задано'}): --source <тека>`);
const out = resolve(opt.out);
if (existsSync(out) && readdirSync(out).length) fail(`Тека ${out} не порожня`);

const t0 = Date.now();
const lines = readFileSync(join(source, CSV), 'utf8').split(/\r?\n/);
const header = lines[0];
const images = findImages(source);
// позиційно, як у симуляторі: 0 ім'я, 1 мітки, 2 Follow-up #, 3 Patient ID, 6 View Position
const rows = lines
  .slice(1)
  .filter(Boolean)
  .map((line) => {
    const c = line.split(',');
    return {
      line,
      name: c[0],
      labels: c[1],
      followup: Number(c[2]),
      patient: c[3],
      view: (c[6] || '').trim().toUpperCase(),
    };
  })
  .filter((r) => images.has(r.name) && (r.view === 'PA' || r.view === 'AP'));
const byPatient = new Map();
for (const r of rows) byPatient.set(r.patient, [...(byPatient.get(r.patient) ?? []), r]);
const multi = [...byPatient.entries()]
  .filter(([, v]) => v.length >= 2)
  .map(([p, v]) => [p, v.sort((a, b) => a.followup - b.followup).slice(0, 2)])
  .sort(([a], [b]) => Number(a) - Number(b));
if (!multi.length) fail('Немає пацієнтів з ≥ 2 фронтальними знімками серед доступних файлів');

// приблизно навпіл: пацієнти з мітками NIH, які оцінює модель (для pnpm demo:check), і без міток (No Finding)
const SHARED =
  /(^|\|)(Atelectasis|Cardiomegaly|Consolidation|Edema|Effusion|Mass|Nodule|Pleural_Thickening|Pneumonia|Pneumothorax)(\||$)/;
const rand = rng(opt.seed);
const withFindings = shuffle(
  multi.filter(([, v]) => v.some((r) => r.labels !== 'No Finding')),
  rand,
);
const normal = shuffle(
  multi.filter(([, v]) => v.every((r) => r.labels === 'No Finding')),
  rand,
);
const patients = Math.ceil(opt.count / 2);
const chosen = [];
for (let i = 0; chosen.length < patients && (i < withFindings.length || i < normal.length); i++) {
  if (i < withFindings.length) chosen.push(withFindings[i]);
  if (chosen.length < patients && i < normal.length) chosen.push(normal[i]);
}
const picked = chosen.flatMap(([, v]) => v).slice(0, opt.count);

mkdirSync(join(out, 'images'), { recursive: true });
const md5 = createHash('md5');
let bytes = 0;
for (const r of picked) {
  const dst = join(out, 'images', r.name);
  copy(images.get(r.name), dst);
  bytes += statSync(dst).size;
  md5.update(r.name);
}
writeFileSync(join(out, CSV), [header, ...picked.map((r) => r.line)].join('\n') + '\n');
const stats = {
  images: picked.length,
  patients: new Set(picked.map((r) => r.patient)).size,
  withFindings: picked.filter((r) => SHARED.test(r.labels)).length,
  views: {
    PA: picked.filter((r) => r.view === 'PA').length,
    AP: picked.filter((r) => r.view === 'AP').length,
  },
  bytes,
};
writeFileSync(
  join(out, 'manifest.json'),
  JSON.stringify(
    {
      source: 'NIH ChestX-ray14',
      seed: opt.seed,
      createdAt: new Date().toISOString(),
      ...stats,
      namesMd5: md5.digest('hex'),
    },
    null,
    2,
  ) + '\n',
);
writeFileSync(
  join(out, 'README.txt'),
  [
    'MediScan — демо-знімки NIH ChestX-ray14 (компактна тека, pnpm demo:pack).',
    '',
    `Знімків: ${stats.images}, пацієнтів: ${stats.patients} (по 2 знімки — повторні), з мітками NIH, які оцінює модель: ${stats.withFindings}.`,
    `Data_Entry_2017.csv — рядки оригінального файлу NIH лише для цих знімків.`,
    '',
    'Використання: у .env.demo задайте DEMO_NIH_DIR=<шлях до цієї теки> і запустіть pnpm demo.',
    '',
    "Джерело: NIH Clinical Center, ChestX-ray14 (відкритий набір). Посилання обов'язкове:",
    'Wang X. et al. ChestX-ray8: Hospital-scale Chest X-ray Database and Benchmarks on Weakly-Supervised',
    'Classification and Localization of Common Thorax Diseases. CVPR 2017.',
    '',
  ].join('\n'),
);
console.log(
  `✔ ${out}: ${stats.images} знімків, ${stats.patients} пацієнтів, з мітками NIH ${stats.withFindings}, ` +
    `PA ${stats.views.PA} / AP ${stats.views.AP}, ${(bytes / 1024 / 1024).toFixed(1)} МБ, ${((Date.now() - t0) / 1000).toFixed(1)} с`,
);
console.log(`  Далі: DEMO_NIH_DIR=${out} у .env.demo -> pnpm demo`);
