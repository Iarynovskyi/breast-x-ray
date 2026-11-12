#!/usr/bin/env node
/**
 * Резервне копіювання MediScan: PostgreSQL (усі дані системи, журнал дій) і том Orthanc (знімки DICOM).
 *
 *   pnpm backup                      # backups/<дата-час>/: mediscan.dump + orthanc-data.tar.gz + manifest.json
 *   pnpm backup -- --hot             # без зупинки Orthanc (швидше, але копія тому може бути неузгодженою)
 *   pnpm backup verify <тека>        # перевірити копію: відновити БД у тимчасову базу й порахувати рядки, архів — цілісність
 *   pnpm backup restore <тека>       # ВІДНОВИТИ: замінює поточні БД і знімки Orthanc даними з копії
 *
 * Тека копій — BACKUP_DIR (за замовчуванням ./backups, у git не потрапляє). Копія містить дані пацієнтів:
 * зберігайте її як медичні дані (шифрований диск, обмежений доступ). .env у копію НЕ входить — збережіть його окремо:
 * без PATIENT_ID_SECRET ті самі пацієнти після відновлення отримають нові номери.
 * Redis (сесії, черги) не копіюється: після відновлення всі виходять із системи.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2).filter((a) => a !== '--');
const cmd = ['verify', 'restore'].includes(argv[0]) ? argv[0] : 'backup';
const HOT = argv.includes('--hot');
const PROJECT = process.env.COMPOSE_PROJECT_NAME || 'mediscan';
const PG_IMAGE = 'postgres:18.6-alpine'; // уже є в стеку: tar / gzip для тому Orthanc без завантаження інших образів

const say = (s) => console.log(`▶ ${s}`);
const fail = (s) => {
  console.error(`✖ ${s}`);
  process.exit(1);
};

function findDocker() {
  const c = ['docker'];
  if (process.platform === 'win32') {
    c.push(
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
  return c.find((x) => spawnSync(x, ['--version']).status === 0) ?? fail('Не знайдено Docker');
}
const docker = findDocker();

/** Команда docker; out — файл для stdout (дамп), input — файл для stdin (відновлення). */
function run(args, { out, input, allowFail = false } = {}) {
  const r = spawnSync(docker, args, {
    cwd: ROOT,
    input: input ? readFileSync(input) : undefined,
    stdio: ['pipe', out ? 'pipe' : 'inherit', 'pipe'],
    maxBuffer: 1024 * 1024 * 1024 * 8,
  });
  if (r.status !== 0 && !allowFail)
    fail(`docker ${args.slice(0, 4).join(' ')}…: ${r.stderr?.toString().trim()}`);
  if (out) writeFileSync(out, r.stdout);
  return r;
}
const compose = (a, o) => run(['compose', ...a], o);
const md5 = (file) =>
  new Promise((ok) => {
    const h = createHash('md5');
    createReadStream(file)
      .on('data', (d) => h.update(d))
      .on('end', () => ok(h.digest('hex')));
  });
const volume = `${PROJECT}_orthanc-data`;
const hostPath = (p) => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);

async function backup() {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const dir = resolve(process.env.BACKUP_DIR || join(ROOT, 'backups'), stamp);
  mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  say(`Копія в ${dir}`);

  say('PostgreSQL: pg_dump (формат custom, без зупинки)');
  compose(['exec', '-T', 'postgres', 'pg_dump', '-U', 'mediscan', '-d', 'mediscan', '-Fc'], {
    out: join(dir, 'mediscan.dump'),
  });

  if (!HOT) {
    say(
      'Orthanc: зупинка на час архівації (апарати повторять надсилання; api продовжить з того самого місця журналу змін)',
    );
    compose(['stop', 'orthanc']);
  }
  try {
    say(`Orthanc: архів тому ${volume}`);
    run([
      'run',
      '--rm',
      '-v',
      `${volume}:/data:ro`,
      '-v',
      `${hostPath(dir)}:/backup`,
      PG_IMAGE,
      'tar',
      'czf',
      '/backup/orthanc-data.tar.gz',
      '-C',
      '/data',
      '.',
    ]);
  } finally {
    if (!HOT) compose(['start', 'orthanc']);
  }

  const migrations = readdirSync(join(ROOT, 'apps', 'api', 'prisma', 'migrations')).filter((x) =>
    /^\d{14}_/.test(x),
  );
  const files = {};
  for (const f of ['mediscan.dump', 'orthanc-data.tar.gz']) {
    files[f] = { bytes: statSync(join(dir, f)).size, md5: await md5(join(dir, f)) };
  }
  writeFileSync(
    join(dir, 'manifest.json'),
    JSON.stringify(
      { createdAt: new Date().toISOString(), hot: HOT, files, lastMigration: migrations.sort().at(-1) },
      null,
      2,
    ),
  );
  say(
    `Готово за ${Math.round((Date.now() - t0) / 1000)} с: ${Object.entries(files)
      .map(([k, v]) => `${k} ${(v.bytes / 1e6).toFixed(1)} МБ`)
      .join(', ')}`,
  );
  console.log('  Перевірити копію: pnpm backup verify ' + dir);
  console.log('  .env у копію не входить — збережіть його окремо (PATIENT_ID_SECRET!).');
}

function checkDir(dir) {
  if (!dir || !existsSync(join(dir, 'manifest.json'))) fail('Вкажіть теку копії (з manifest.json)');
  return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
}

async function verify(dir) {
  const m = checkDir(dir);
  say('Контрольні суми');
  for (const [f, v] of Object.entries(m.files)) {
    const got = await md5(join(dir, f));
    if (got !== v.md5) fail(`${f}: md5 не збігається (копія пошкоджена)`);
    console.log(`  ${f}: OK`);
  }
  say('PostgreSQL: відновлення в тимчасову базу mediscan_verify');
  const psql = (sql, db = 'mediscan') =>
    compose(['exec', '-T', 'postgres', 'psql', '-U', 'mediscan', '-d', db, '-tAc', sql], {
      out: join(dir, '.verify.out'),
    });
  psql('DROP DATABASE IF EXISTS mediscan_verify WITH (FORCE)');
  psql('CREATE DATABASE mediscan_verify');
  try {
    compose(
      [
        'exec',
        '-T',
        'postgres',
        'pg_restore',
        '-U',
        'mediscan',
        '-d',
        'mediscan_verify',
        '--no-owner',
        '--no-acl',
      ],
      {
        input: join(dir, 'mediscan.dump'),
      },
    );
    psql(
      `SELECT 'досліджень: ' || (SELECT count(*) FROM studies) || ', аналізів: ' || (SELECT count(*) FROM analyses) || ', користувачів: ' || (SELECT count(*) FROM users) || ', записів журналу: ' || (SELECT count(*) FROM audit_log) || ', остання міграція: ' || (SELECT migration_name FROM "_prisma_migrations" ORDER BY finished_at DESC LIMIT 1)`,
      'mediscan_verify',
    );
    console.log(`  ${readFileSync(join(dir, '.verify.out'), 'utf8').trim()}`);
  } finally {
    psql('DROP DATABASE IF EXISTS mediscan_verify WITH (FORCE)');
  }
  say('Orthanc: цілісність архіву');
  const r = run(
    [
      'run',
      '--rm',
      '-v',
      `${hostPath(resolve(dir))}:/backup:ro`,
      PG_IMAGE,
      'sh',
      '-c',
      'tar tzf /backup/orthanc-data.tar.gz | wc -l',
    ],
    {
      out: join(dir, '.verify.out'),
    },
  );
  console.log(
    `  файлів в архіві: ${readFileSync(join(dir, '.verify.out'), 'utf8').trim()} (код ${r.status})`,
  );
  say('Копія придатна до відновлення');
}

async function restore(dir) {
  checkDir(dir);
  await verify(dir);
  say('Відновлення: зупинка api, web, viewer, orthanc');
  compose(['stop', 'api', 'web', 'viewer', 'orthanc']);
  say('PostgreSQL: pg_restore --clean (поточні дані замінюються копією)');
  compose(
    ['exec', '-T', 'postgres', 'pg_restore', '-U', 'mediscan', '-d', 'mediscan', '--clean', '--if-exists'],
    {
      input: join(dir, 'mediscan.dump'),
    },
  );
  say(`Orthanc: том ${volume} з архіву`);
  run([
    'run',
    '--rm',
    '-v',
    `${volume}:/data`,
    '-v',
    `${hostPath(resolve(dir))}:/backup:ro`,
    PG_IMAGE,
    'sh',
    '-c',
    'rm -rf /data/* && tar xzf /backup/orthanc-data.tar.gz -C /data',
  ]);
  say('Запуск (migrate застосує новіші міграції, якщо копія старіша за код)');
  compose(['up', '-d']);
  say('Готово. Сесії й черги (Redis) не відновлюються: користувачі входять знову.');
}

if (cmd === 'backup') await backup();
else if (cmd === 'verify') await verify(resolve(argv[1] ?? ''));
else await restore(resolve(argv[1] ?? ''));
