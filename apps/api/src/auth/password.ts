import { randomInt } from 'node:crypto';

import { type Algorithm, hash, verify } from '@node-rs/argon2';

/** argon2id з параметрами OWASP (19 МіБ, 2 проходи, 1 потік) — типові для @node-rs/argon2, задаємо явно. */
// Algorithm.Argon2id = 2 (const enum: з isolatedModules значення задаємо числом)
const ARGON2 = { algorithm: 2 as Algorithm, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2);
}

/** Хеш для порівняння, коли користувача немає: час відповіді не видає, чи існує логін. */
let dummyHash: Promise<string> | null = null;

export async function verifyPassword(passwordHash: string | null, password: string): Promise<boolean> {
  if (!passwordHash) {
    dummyHash ??= hashPassword('mediscan-dummy-password');
    await verify(await dummyHash, password).catch(() => false);
    return false;
  }
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

/** Помилка правил пароля українською або null. */
export function passwordProblem(password: string, login?: string): string | null {
  if (password.length < PASSWORD_MIN) return `Пароль має містити щонайменше ${PASSWORD_MIN} символів`;
  if (password.length > PASSWORD_MAX) return `Пароль задовгий (до ${PASSWORD_MAX} символів)`;
  if (login && password.trim().toLowerCase() === login.toLowerCase())
    return 'Пароль не може збігатися з логіном';
  if (/^(.)\1+$/.test(password)) return 'Пароль не може складатися з одного повтореного символу';
  return null;
}

/** Тимчасовий пароль: 16 символів без схожих між собою (0/O, 1/l/I). */
export function generatePassword(length = 16): string {
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

/** Логін: 3–32 символи a-z, 0-9, «.», «-», «_», у нижньому регістрі. */
export const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}
