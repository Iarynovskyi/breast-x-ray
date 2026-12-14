import type { Request } from 'express';

import type { AppConfig } from '../config/config';
import { lockedMessage } from './auth.service';
import { originAllowed, parseCookies } from './http';
import {
  generatePassword,
  hashPassword,
  LOGIN_RE,
  normalizeLogin,
  passwordProblem,
  verifyPassword,
} from './password';
import { hasRole } from './roles';
import { safeEqual } from './session.store';

describe('паролі', () => {
  it('argon2id: хеш не містить пароля, перевірка працює', async () => {
    const h = await hashPassword('correct horse battery');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(h).not.toContain('correct');
    expect(await verifyPassword(h, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(h, 'wrong horse battery')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
    expect(await verifyPassword(null, 'x')).toBe(false);
  });

  it('правила: ≥ 10 символів, не логін, не один повторений символ', () => {
    expect(passwordProblem('short')).toMatchObject({ code: 'PASSWORD_TOO_SHORT', params: { min: 10 } });
    expect(passwordProblem('radiolog12', 'Radiolog12')?.code).toBe('PASSWORD_EQUALS_LOGIN');
    expect(passwordProblem('aaaaaaaaaaaa')?.code).toBe('PASSWORD_ONE_CHAR');
    expect(passwordProblem('x'.repeat(129))).toMatchObject({
      code: 'PASSWORD_TOO_LONG',
      params: { max: 128 },
    });
    expect(passwordProblem('Довгий пароль 2026')).toBeNull();
  });

  it('тимчасовий пароль: 16 символів без схожих 0/O, 1/l/I', () => {
    const all = Array.from({ length: 50 }, () => generatePassword()).join('');
    expect(generatePassword()).toHaveLength(16);
    expect(all).not.toMatch(/[0O1lI]/);
  });

  it('логін нормалізується до нижнього регістру', () => {
    expect(normalizeLogin('  Radiolog1 ')).toBe('radiolog1');
    expect(LOGIN_RE.test('radiolog1')).toBe(true);
    expect(LOGIN_RE.test('ra')).toBe(false);
    expect(LOGIN_RE.test('лікар')).toBe(false);
    expect(LOGIN_RE.test('a b c')).toBe(false);
  });
});

describe('http-допоміжні', () => {
  it('cookie', () => {
    expect(parseCookies('a=1; ms_session=abc%2Fd; b=2')).toEqual({ a: '1', ms_session: 'abc/d', b: '2' });
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies('x=%E0%A4%A')).toEqual({});
  });

  it('Origin: власна адреса або PUBLIC_URL; без Origin: дозволено', () => {
    const cfg = { PUBLIC_URL: 'https://10.0.0.5:8443' } as AppConfig;
    const req = (origin: string | undefined, host = 'localhost:8080') =>
      ({ headers: { origin, host } }) as unknown as Request;
    expect(originAllowed(req(undefined), cfg)).toBe(true);
    expect(originAllowed(req('http://localhost:8080'), cfg)).toBe(true);
    expect(originAllowed(req('https://10.0.0.5:8443', 'api:3000'), cfg)).toBe(true);
    expect(originAllowed(req('https://evil.example'), cfg)).toBe(false);
    expect(originAllowed(req('null'), cfg)).toBe(false);
  });

  it('порівняння токенів і ролі', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(hasRole(['admin', 'doctor'], 'doctor')).toBe(true);
    expect(hasRole(['technician'], 'doctor', 'admin')).toBe(false);
    expect(hasRole(undefined, 'doctor')).toBe(false);
  });

  it('повідомлення про блокування округлює вгору до хвилин', () => {
    expect(lockedMessage(15 * 60_000)).toMatchObject({ code: 'AUTH_LOGIN_LOCKED', params: { minutes: 15 } });
    expect(lockedMessage(61_000).params).toEqual({ minutes: 2 });
    expect(lockedMessage(5_000).params).toEqual({ minutes: 1 });
  });
});
