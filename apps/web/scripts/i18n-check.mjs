#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const LOCALES = join(SRC, 'locales');
const problems = [];

function flatten(obj, prefix = '', out = new Set()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else out.add(key);
  }
  return out;
}
const nsFiles = (lang) => readdirSync(join(LOCALES, lang)).filter((f) => f.endsWith('.json'));
const namespaces = new Set([...nsFiles('en'), ...nsFiles('uk')]);
for (const f of namespaces) {
  const read = (lang) => {
    try {
      return flatten(JSON.parse(readFileSync(join(LOCALES, lang, f), 'utf8')));
    } catch (e) {
      problems.push(`${lang}/${f}: ${e.message}`);
      return new Set();
    }
  };
  const en = read('en');
  const uk = read('uk');
  for (const k of en) if (!uk.has(k)) problems.push(`uk/${f}: немає ключа «${k}»`);
  for (const k of uk) if (!en.has(k)) problems.push(`en/${f}: немає ключа «${k}»`);
}

const ALLOW = new Set([
  'MediScan',
  'OHIF',
  'DICOM',
  'JPEG',
  'PNG',
  'PDF',
  'PACS',
  'CSV',
  'Orthanc',
  'AUROC',
  'IP',
  'AE',
  'SR',
  'MD5',
  'md5',
  'Grad-CAM',
  'EN',
  'Youden',
  'F1',
  'PA',
  'AP',
  'CPU',
  'GPU',
  'NIH',
  'MIMIC',
  'HTTPS',
  'QR',
]);
const USER_ATTRS = new Set([
  'label',
  'title',
  'placeholder',
  'aria-label',
  'alt',
  'description',
  'caption',
  'error',
  'hint',
  'aria-description',
  'aria-valuetext',
]);
const CYR = /[А-Яа-яІіЇїЄєҐґ]/;
const WORD = /[A-Za-z][A-Za-z0-9-]+/g;

function english(text) {
  const words = text.match(WORD) ?? [];
  return words.some((w) => !ALLOW.has(w));
}

function files(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e === 'locales' || e === 'test') continue;
      files(p, out);
    } else if (/\.(tsx?|mts)$/.test(e) && !/\.test\.tsx?$/.test(e) && !e.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

for (const file of files(SRC)) {
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const rel = relative(ROOT, file);
  const report = (node, what, value) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    problems.push(`${rel}:${line + 1}: ${what}: «${value.trim().slice(0, 80)}»`);
  };
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      const v = node.getText(sf).trim();
      if (v && (CYR.test(v) || english(v))) report(node, 'текст у JSX', v);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const v = node.text;
      if (CYR.test(v)) report(node, 'кирилиця в рядку', v);
      else if (ts.isJsxAttribute(node.parent) && USER_ATTRS.has(node.parent.name.getText(sf)) && english(v))
        report(node, `атрибут ${node.parent.name.getText(sf)}`, v);
    } else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ');
      if (CYR.test(parts)) report(node, 'кирилиця в шаблоні', parts);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

if (problems.length) {
  console.error(`i18n:check: проблем: ${problems.length}`);
  for (const p of problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`i18n:check: ок: ${namespaces.size} просторів імен, ключі en = uk, «зашитих» текстів немає`);
