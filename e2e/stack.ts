import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
}

export const LOGINS = { doctor: 'e2e-doctor', doctor2: 'e2e-doctor2', technician: 'e2e-technician' } as const;
const ROLES = { doctor: 'doctor', doctor2: 'doctor', technician: 'technician' } as const;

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
