#!/usr/bin/env node
/**
 * Одна команда для демонстрації MediScan:
 *   pnpm demo            # підняти стек, створити користувачів doctor / lab / admin, надіслати 20 знімків NIH
 *   pnpm demo --reset    # те саме з чистими даними: УСІ дані (БД, Orthanc, Redis) видаляються
 *   pnpm demo --no-build # не перезбирати образи (швидше, якщо код не змінювався)
 *
 * Паролі демо-користувачів — у .env.demo (не в git; шаблон — .env.demo.example). Якщо .env або .env.demo немає,
 * скрипт створить їх із шаблонів з випадковими секретами. Знімки — лише NIH ChestX-ray14 (DEMO_NIH_DIR).
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { login, parseEnv } from './lib/env.mjs';
import { describeError, request, webTarget } from './lib/http.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const RESET = args.has('--reset');
const BUILD = !args.has('--no-build');
const t0 = Date.now();

const say = (s) => console.log(`\n▶ ${s}`);
const fail = (s) => {
  console.error(`\n✖ ${s}`);
  process.exit(1);
};
const secret = () => randomBytes(24).toString('base64url');

/** .env з .env.example: кожне «change-me…» замінюється випадковим секретом. */
function ensureEnv(target, example, label) {
  const file = join(ROOT, target);
  if (existsSync(file)) return false;
  const text = readFileSync(join(ROOT, example), 'utf8').replace(/=change-me[^\s#]*/g, () => `=${secret()}`);
  writeFileSync(file, text, { mode: 0o600 });
  console.log(`  створено ${target} з ${example} (${label}; випадкові секрети, файл не потрапляє в git)`);
  return true;
}

/** docker: з PATH, а на Windows — ще й із типового місця Docker Desktop. */
function findDocker() {
  const candidates = ['docker'];
  if (process.platform === 'win32') {
    candidates.push(
      join(
        process.env.ProgramFiles ?? 'C:\\Program Files',
        'Docker',
        'Docker',
        'resources',
        'bin',
        'docker.exe',
      ),
      join(process.env.LOCALAPPDATA ?? '', 'Programs', 'DockerDesktop', 'resources', 'bin', 'docker.exe'),
    );
  }
  for (const c of candidates) {
    const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) return c;
  }
  return fail('Не знайдено Docker. Встановіть Docker Desktop / Docker Engine і запустіть його.');
}

const docker = findDocker();
const compose = (a, opts = {}) => {
  const r = spawnSync(docker, ['compose', ...a], {
    cwd: ROOT,
    stdio: opts.input || opts.quiet ? ['pipe', 'pipe', 'pipe'] : 'inherit',
    input: opts.input,
    encoding: 'utf8',
  });
  if (r.status !== 0 && !opts.allowFail)
    fail(`docker compose ${a.join(' ')}: код ${r.status}${r.stderr ? `\n${r.stderr}` : ''}`);
  return r;
};

// ------------------------------------------------------------------ 1. налаштування
say('Налаштування');
ensureEnv('.env', '.env.example', 'налаштування сервера');
const createdDemo = ensureEnv('.env.demo', '.env.demo.example', 'паролі демо-користувачів');
const env = parseEnv(join(ROOT, '.env'));
const demo = parseEnv(join(ROOT, '.env.demo'));
if (!existsSync(join(ROOT, 'model-bundle', 'model_card.json'))) {
  fail('Немає пакета моделі: покладіть його в model-bundle/ (README, розд. 1). Ваги в git не зберігаються.');
}
// змінна середовища має перевагу над .env.demo (напр. DEMO_NIH_DIR=./demo-pack pnpm demo на іншому комп'ютері)
const nih = process.env.DEMO_NIH_DIR || demo.DEMO_NIH_DIR;
if (!nih || !existsSync(nih))
  fail(`DEMO_NIH_DIR у .env.demo не вказує на теку NIH ChestX-ray14 (зараз: ${nih || 'порожньо'})`);
const users = [
  {
    login: demo.DEMO_DOCTOR_LOGIN || 'doctor',
    roles: ['doctor'],
    password: demo.DEMO_DOCTOR_PASSWORD,
    label: 'лікар',
  },
  {
    login: demo.DEMO_LAB_LOGIN || 'lab',
    roles: ['technician'],
    password: demo.DEMO_LAB_PASSWORD,
    label: 'лаборант',
  },
  {
    login: demo.DEMO_ADMIN_LOGIN || 'admin',
    roles: ['admin'],
    password: demo.DEMO_ADMIN_PASSWORD,
    label: 'адміністратор',
  },
];
for (const u of users)
  if (!u.password || u.password.length < 10)
    fail(`Пароль для ${u.login} у .env.demo — щонайменше 10 символів`);

// ------------------------------------------------------------------ 2. стек
if (RESET) {
  say('Скидання: docker compose down -v (видаляються всі дані демо: БД, знімки Orthanc, Redis)');
  compose(['down', '-v', '--remove-orphans']);
  // відповідність знімків NIH (для pnpm demo:check) — від старих досліджень, яких уже немає
  rmSync(join(ROOT, 'demo-truth', 'nih_truth.jsonl'), { force: true });
}
say(`Запуск стеку${BUILD ? ' (зі збіркою образів)' : ''}`);
compose(['up', '-d', ...(BUILD ? ['--build'] : [])]);

// Готовність — зсередини контейнера api (http://127.0.0.1:3000): не залежить від HTTPS web і сертифіката, тож з
// --reset користувачі створюються одразу, щойно api готовий, навіть якщо до web з цього комп'ютера не достукатись.
say('Очікування готовності api (модель завантажується до ~1 хв)');
const apiHealth = () =>
  compose(
    [
      'exec',
      '-T',
      'api',
      'node',
      '-e',
      "fetch('http://127.0.0.1:3000/api/health').then(async r=>{const b=await r.json();process.exit(r.ok&&b.status==='ok'?0:1)}).catch(()=>process.exit(1))",
    ],
    { allowFail: true, quiet: true },
  ).status === 0;
for (let i = 0; !apiHealth(); i++) {
  if (i > 150) {
    fail(
      'api не готовий за 5 хв. Подивіться: docker compose ps; docker compose logs --tail 50 api inference migrate',
    );
  }
  await new Promise((r) => setTimeout(r, 2000));
}

// ------------------------------------------------------------------ 3. користувачі
say('Демо-користувачі (паролі — з .env.demo)');
for (const u of users) {
  const r = compose(
    [
      'exec',
      '-T',
      'api',
      'node',
      'dist/cli/users.js',
      'create',
      '--login',
      u.login,
      ...u.roles.flatMap((x) => ['--role', x]),
      '--password-stdin',
      '--update',
    ],
    { input: `${u.password}\n${u.password}\n` },
  );
  console.log(
    `  ${u.login.padEnd(8)} — ${u.label}${r.stdout?.includes('оновлено') ? ' (пароль оновлено)' : ''}`,
  );
}

// web — та адреса, якою користуються люди (з сертифікатом — HTTPS з довірою саме до нього, scripts/lib/http.mjs)
const target = webTarget(ROOT, env);
say(`Перевірка web (${target.base}${target.tls ? ', HTTPS' : ''})`);
for (let i = 0; ; i++) {
  try {
    const r = await request(target, '/api/health');
    if (r.ok && (await r.json()).status === 'ok') break;
    if (i > 30) fail(`${target.base}/api/health: HTTP ${r.status}. docker compose logs --tail 50 web`);
  } catch (e) {
    if (i > 30) {
      fail(
        `web недоступний: ${describeError(target, e)}\n  Користувачі вже створені; стан — docker compose ps, ` +
          'docker compose logs --tail 50 web.',
      );
    }
  }
  await new Promise((r) => setTimeout(r, 2000));
}

// ------------------------------------------------------------------ 4. симулятор апарата
say('Симулятор апарата: 20 знімків NIH (повторні знімки пацієнтів), ~1 хв');
const sim = join(ROOT, 'tools', 'simulator');
const venvPy = join(sim, '.venv', process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python');
/** Python >= 3.12 (залежності симулятора — numpy 2.5 — його потребують). */
const okPython = (py, pre = []) => {
  const r = spawnSync(py, [...pre, '-c', 'import sys; print(sys.version_info >= (3, 12))'], {
    encoding: 'utf8',
  });
  return r.status === 0 && r.stdout.trim() === 'True';
};
function pickPython() {
  const c = [];
  if (process.env.DEMO_PYTHON) c.push([process.env.DEMO_PYTHON, []]);
  c.push(['python3.13', []], ['python3.12', []], ['python3', []], ['python', []]);
  if (process.platform === 'win32') {
    c.push(['py', ['-3.13']], ['py', ['-3.12']]);
    for (const v of ['313', '312', '314']) {
      c.push([join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Python', `Python${v}`, 'python.exe'), []]);
    }
  }
  return (
    c.find(([py, pre]) => okPython(py, pre)) ??
    fail('Потрібен Python 3.12+ для симулятора: встановіть його або задайте DEMO_PYTHON')
  );
}
const simReady = () =>
  existsSync(venvPy) &&
  okPython(venvPy) &&
  spawnSync(venvPy, ['-c', 'import numpy, pydicom, pynetdicom, PIL'], { encoding: 'utf8' }).status === 0;
if (!simReady()) {
  if (existsSync(venvPy) && !okPython(venvPy)) {
    console.log('  venv симулятора зі старим Python — створюю заново');
    rmSync(join(sim, '.venv'), { recursive: true, force: true });
  }
  if (!existsSync(venvPy)) {
    const [py, pre] = pickPython();
    console.log(`  створюю venv симулятора (${[py, ...pre].join(' ')} -m venv)`);
    if (spawnSync(py, [...pre, '-m', 'venv', join(sim, '.venv')], { stdio: 'inherit' }).status !== 0) {
      fail(`Не вдалося створити venv (${py}); задайте DEMO_PYTHON`);
    }
  }
  console.log('  залежності симулятора з PyPI (requirements.txt)');
  if (
    spawnSync(
      venvPy,
      ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', '-r', join(sim, 'requirements.txt')],
      {
        stdio: 'inherit',
      },
    ).status !== 0
  ) {
    fail('Не вдалося встановити залежності симулятора');
  }
}
const s = spawnSync(
  venvPy,
  [
    '-m',
    'simulator',
    'send',
    '--source',
    nih,
    '--count',
    '20',
    '--followups',
    '--rate',
    '3s',
    '--port',
    env.DICOM_PORT || '4242',
  ],
  { cwd: sim, stdio: 'inherit' },
);
if (s.status !== 0) fail('Симулятор завершився з помилкою');

// ------------------------------------------------------------------ 5. готово
say('Очікування аналізу');
try {
  const doc = await login(target, users[0].login, users[0].password);
  try {
    for (let i = 0; i < 90; i++) {
      const sum = await doc.get('/api/studies/summary');
      if (sum.pending === 0 && sum.main + sum.unreliable >= 20) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  } finally {
    await doc.logout();
  }
} catch (e) {
  console.log(`  не вдалося дочекатися аналізу через web: ${describeError(target, e)}`);
}
const sec = Math.round((Date.now() - t0) / 1000);
const publicUrl = env.PUBLIC_URL || target.base;
const tlsNote = target.tls
  ? `
  HTTPS увімкнено (infra/tls/server.crt). Телефон відкриє ${publicUrl.replace(/\/$/, '')}/m без попереджень, лише якщо
  довіряє центру сертифікації mkcert: rootCA.pem з «mkcert -CAROOT» — на телефон (НЕ rootCA-key.pem),
  кроки для Android / iOS — infra/tls/README.md, розд. 6.`
  : `
  Без HTTPS MediScan відкривається лише на цьому комп'ютері. Демо з телефона в одній Wi-Fi: pnpm lan
  (README, «Демо з телефона в одній Wi-Fi»).`;
console.log(`
✔ Демо готове за ${Math.floor(sec / 60)} хв ${sec % 60} с.

  MediScan:  ${publicUrl}
  Телефон:   ${publicUrl.replace(/\/$/, '')}/m  (лаборант)
  OHIF:      ${env.OHIF_PUBLIC_URL || 'http://localhost:8043/ohif/viewer'}  (після входу лікаря)
  Вхід:      ${users.map((u) => `${u.login} (${u.label})`).join(', ')} — паролі в .env.demo${createdDemo ? ' (щойно згенеровано)' : ''}
${tlsNote}

  Сценарій: лікар — робочий список -> картка -> ✓ / ✗ -> висновок -> «Підтвердити» -> PDF;
  лаборант — «Завантаження» (JPEG / PNG / DICOM) і телефон (/m); адміністратор — статистика й адміністрування.
  Перевірити рівні моделі на мітках NIH: pnpm demo:check  (панель у картці лікаря — DEMO_SHOW_TRUTH=true у .env)
  Повторити з чистими даними: pnpm demo --reset
`);
