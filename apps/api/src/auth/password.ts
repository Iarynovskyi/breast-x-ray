import { randomInt } from 'node:crypto';

import { type Algorithm, hash, verify } from '@node-rs/argon2';

const ARGON2 = { algorithm: 2 as Algorithm, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2);
}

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

export function passwordProblem(
  password: string,
  login?: string,
): { code: string; message: string; params?: Record<string, number> } | null {
  if (password.length < PASSWORD_MIN)
    return {
      code: 'PASSWORD_TOO_SHORT',
      message: `The password must be at least ${PASSWORD_MIN} characters long`,
      params: { min: PASSWORD_MIN },
    };
  if (password.length > PASSWORD_MAX)
    return {
      code: 'PASSWORD_TOO_LONG',
      message: `The password is too long (up to ${PASSWORD_MAX} characters)`,
      params: { max: PASSWORD_MAX },
    };
  if (login && password.trim().toLowerCase() === login.toLowerCase())
    return { code: 'PASSWORD_EQUALS_LOGIN', message: 'The password must not match the login' };
  if (/^(.)\1+$/.test(password))
    return { code: 'PASSWORD_ONE_CHAR', message: 'The password must not consist of one repeated character' };
  return null;
}

export function generatePassword(length = 16): string {
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

export const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export function normalizeLogin(login: string): string {
  return login.trim().toLowerCase();
}
