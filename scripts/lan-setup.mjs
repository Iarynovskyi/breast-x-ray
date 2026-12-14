#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseEnv } from './lib/env.mjs';
import { mkcertCaRoot } from './lib/http.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const ipArg = argv.includes('--ip') ? argv[argv.indexOf('--ip') + 1] : null;
const say = (s) => console.log(`\n▶ ${s}`);
const fail = (s) => {
  console.error(`\n✖ ${s}`);
  process.exit(1);
};

function lanAddresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const [x, y] = a.address.split('.').map(Number);
      const priv = x === 10 || (x === 192 && y === 168) || (x === 172 && y >= 16 && y <= 31);
      const virtual = /^(docker|br-|veth|vbox|vmnet|utun|tun|tap|vEthernet|wsl|bridge)/i.test(name);
      if (priv)
        out.push({
          name,
          address: a.address,
          rank: virtual ? 2 : /^(en|eth|wlan|wi-?fi|wl)/i.test(name) ? 0 : 1,
        });
    }
  }
  return out.sort((a, b) => a.rank - b.rank);
}

const candidates = lanAddresses();
const ip = ipArg ?? candidates[0]?.address;
if (!ip || !/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) {
  fail(
    "Не вдалося визначити IP у локальній мережі. Під'єднайтеся до Wi-Fi або задайте вручну: pnpm lan -- --ip 192.168.1.20",
  );
}
say(`IP цього комп'ютера: ${ip}`);
if (!ipArg && candidates.length > 1) {
  console.log(
    `  інші адреси: ${candidates
      .slice(1)
      .map((c) => `${c.address} (${c.name})`)
      .join(', ')}`,
  );
  console.log('  якщо потрібна інша: pnpm lan -- --ip <адреса>');
}

const crtFile = join(ROOT, 'infra', 'tls', 'server.crt');
const keyFile = join(ROOT, 'infra', 'tls', 'server.key');

function certCovers(file, addr) {
  if (!existsSync(file) || !existsSync(keyFile)) return false;
  try {
    const c = new X509Certificate(readFileSync(file));
    const san = c.subjectAltName ?? '';
    return (
      san.includes(`IP Address:${addr}`) && san.includes('DNS:localhost') && new Date(c.validTo) > new Date()
    );
  } catch {
    return false;
  }
}

say('Сертифікат (infra/tls/server.crt)');
if (certCovers(crtFile, ip)) {
  console.log(`  уже є і містить ${ip} та localhost, не змінюю`);
} else {
  const has = spawnSync('mkcert', ['-version'], { encoding: 'utf8' }).status === 0;
  if (!has) {
    fail(
      'Немає mkcert. Встановіть його (macOS: brew install mkcert; Windows: winget install FiloSottile.mkcert або\n' +
        '  choco install mkcert), один раз виконайте «mkcert -install» і запустіть pnpm lan ще раз.\n' +
        '  Докладно: infra/tls/README.md, розд. 1.',
    );
  }
  const args = ['-cert-file', crtFile, '-key-file', keyFile, ip, 'localhost', '127.0.0.1'];
  console.log(
    `  ${existsSync(crtFile) ? 'наявний не містить цієї IP, випускаю новий' : 'випускаю'}: mkcert ${[...args.slice(4)].join(' ')}`,
  );
  if (!DRY) {
    const r = spawnSync('mkcert', args, { cwd: ROOT, encoding: 'utf8' });
    if (r.status !== 0) fail(`mkcert: ${r.stderr || r.stdout}`);
  }
}

const envFile = join(ROOT, '.env');
if (!existsSync(envFile)) fail('Немає .env, спершу pnpm demo (він створить .env з .env.example)');
const env = parseEnv(envFile);
const webPort = env.WEB_PORT || '8080';
const viewerPort = env.VIEWER_PORT || '8043';
const want = {
  WEB_BIND: '0.0.0.0',
  VIEWER_BIND: '0.0.0.0',
  PUBLIC_URL: `https://${ip}:${webPort}`,
  OHIF_PUBLIC_URL: `https://${ip}:${viewerPort}/ohif/viewer`,
};
say('.env: чотири змінні');
let text = readFileSync(envFile, 'utf8');
const eol = text.includes('\r\n') ? '\r\n' : '\n';
for (const [k, v] of Object.entries(want)) {
  const re = new RegExp(`^${k}=.*$`, 'gm');
  const present = new RegExp(`^${k}=`, 'm').test(text);
  const was = parseEnv(envFile)[k];
  console.log(
    `  ${k}=${v}${was === v ? '  (без змін)' : was !== undefined ? `  (було ${was || 'порожньо'})` : '  (додано)'}`,
  );
  text = present ? text.replace(re, `${k}=${v}`) : `${text.replace(/\s*$/, '')}${eol}${k}=${v}${eol}`;
}
if (!DRY) writeFileSync(envFile, text);

say('Застосування налаштувань (docker compose up -d: усі сервіси, зокрема модель)');
if (!DRY) {
  const r = spawnSync('docker', ['compose', 'up', '-d'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (r.status !== 0)
    fail('docker compose up -d не вдався (чи запущено Docker? чи вільні порти, pnpm demo підкаже)');
}

const caroot = mkcertCaRoot();
console.log(`
${DRY ? '✔ Перевірка без змін (--dry-run).' : '✔ Готово.'}

  Комп'ютер:  ${want.PUBLIC_URL}
  Телефон:    ${want.PUBLIC_URL}/m  (телефон у тій самій Wi-Fi)

  Далі вручну:
  1) Телефон має довіряти центру сертифікації mkcert. Передайте на телефон ЛИШЕ
     ${caroot ? join(caroot, 'rootCA.pem') : '<тека з «mkcert -CAROOT»>/rootCA.pem'}
     (НЕ rootCA-key.pem) і встановіть його: infra/tls/README.md, розд. 6 (Android / iOS).
  2) Якщо телефон не відкриває сторінку, дозвольте вхідні ${webPort} і ${viewerPort} у брандмауері лише для
     локальної мережі (macOS: Системні параметри -> Мережа -> Брандмауер; Windows: infra/tls/README.md, розд. 2).
  3) IP змінилась (інша Wi-Fi): запустіть pnpm lan ще раз.
`);
