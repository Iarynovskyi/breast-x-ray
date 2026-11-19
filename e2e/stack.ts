import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Облікові дані прогону: лише в test-results (не в git), паролі випадкові. */
const CREDS = join(ROOT, 'e2e', 'test-results', '.credentials.json');

export interface Account {
  login: string;
  password: string;
}
export interface Credentials {
  doctor: Account;
  doctor2: Account;
  technician: Account;
  admin: Account;
}

export const LOGINS = {
  doctor: 'e2e-doctor',
  doctor2: 'e2e-doctor2',
  technician: 'e2e-technician',
  admin: 'e2e-admin',
} as const;
const ROLES = { doctor: 'doctor', doctor2: 'doctor', technician: 'technician', admin: 'admin' } as const;

/** Команда CLI користувачів у контейнері api (docker compose exec). */
export function usersCli(args: string[], input?: string): string {
  return execFileSync('docker', ['compose', 'exec', '-T', 'api', 'node', 'dist/cli/users.js', ...args], {
    cwd: ROOT,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

export function createAccounts(): Credentials {
  const creds = {} as Credentials;
  for (const key of Object.keys(LOGINS) as (keyof typeof LOGINS)[]) {
    const password = `e2e-${randomBytes(12).toString('base64url')}`;
    usersCli(
      ['create', '--login', LOGINS[key], '--role', ROLES[key], '--password-stdin', '--update'],
      `${password}\n`,
    );
    creds[key] = { login: LOGINS[key], password };
  }
  mkdirSync(dirname(CREDS), { recursive: true });
  writeFileSync(CREDS, JSON.stringify(creds), { mode: 0o600 });
  return creds;
}

export function credentials(): Credentials {
  if (!existsSync(CREDS)) throw new Error('Немає облікових даних прогону: global-setup не виконався');
  return JSON.parse(readFileSync(CREDS, 'utf8')) as Credentials;
}

export function disableAccounts(): void {
  for (const login of Object.values(LOGINS)) {
    try {
      usersCli(['disable', '--login', login]);
    } catch {
      /* немає — нічого вимикати */
    }
  }
  writeFileSync(CREDS, '{}');
}

// ---------------------------------------------------------------------------------------------- фаза 3
/** Змінні кореневого .env (паролі Orthanc для перевірок через REST; у тести не логуються). */
function rootEnv(): Record<string, string> {
  const text = readFileSync(join(ROOT, '.env'), 'utf8');
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]),
  );
}

/** REST Orthanc (127.0.0.1:8042, лише з цієї машини) — перевірити, що саме збережено. */
export async function orthanc(path: string, init: RequestInit = {}): Promise<Response> {
  const env = rootEnv();
  const auth = Buffer.from(`${env.ORTHANC_USER || 'mediscan'}:${env.ORTHANC_PASSWORD}`).toString('base64');
  return fetch(`${process.env.E2E_ORTHANC_URL ?? 'http://127.0.0.1:8042'}${path}`, {
    ...init,
    headers: { Authorization: `Basic ${auth}`, ...(init.headers as Record<string, string> | undefined) },
  });
}

/** Запит до БД від суперкористувача в контейнері postgres (лише читання в тестах). */
export function psql(sql: string): string {
  return execFileSync(
    'docker',
    ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'mediscan', '-d', 'mediscan', '-tAc', sql],
    {
      cwd: ROOT,
      encoding: 'utf8',
    },
  ).trim();
}

/**
 * Знімок NIH ChestX-ray14 (демо-дані) за номером: тека images_001/images набору NIH (E2E_NIH_DIR), а якщо її немає
 * (Mac з компактною текою) — demo-pack/images цього репозиторію (pnpm demo:pack, ті самі знімки NIH).
 */
export function nihPng(n = 0): { name: string; buffer: Buffer } {
  const nih = join(
    process.env.E2E_NIH_DIR ?? 'D:/diploma/breast-x-ray-analysis/BE/data/raw/nih-cxr14',
    'images_001',
    'images',
  );
  const dir = existsSync(nih) ? nih : join(ROOT, 'demo-pack', 'images');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.png'))
    .sort();
  const name = files[n % files.length];
  return { name, buffer: readFileSync(join(dir, name)) };
}
