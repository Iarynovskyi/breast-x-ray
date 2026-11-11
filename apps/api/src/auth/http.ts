import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request, Response } from 'express';

import type { AppConfig } from '../config/config';
import type { Session } from './session.store';

export const SESSION_COOKIE = 'ms_session';

export type AuthedRequest = Request & { auth?: Session };

/** Сесія поточного запиту (guard уже перевірив, що вона є). */
export const CurrentSession = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): Session => ctx.switchToHttp().getRequest<AuthedRequest>().auth!,
);

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || k in out) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* зіпсоване значення — пропускаємо */
    }
  }
  return out;
}

export function sessionToken(req: Request): string | undefined {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE];
}

/** Secure — коли запит прийшов по HTTPS (nginx передає X-Forwarded-Proto) або COOKIE_SECURE=true. */
export function cookieSecure(req: Request, config: AppConfig): boolean {
  if (config.COOKIE_SECURE !== 'auto') return config.COOKIE_SECURE === 'true';
  return req.secure;
}

/**
 * Cookie сесії: httpOnly (JavaScript його не бачить), SameSite=Strict (не надсилається з чужих сайтів), без Max-Age —
 * зникає при закритті браузера (спільні робочі станції). Строк дії контролює сервер.
 */
export function setSessionCookie(res: Response, token: string, secure: boolean): void {
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'strict', secure, path: '/' });
}

export function clearSessionCookie(res: Response, secure: boolean): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'strict', secure, path: '/' });
}

/**
 * Перевірка Origin для змінюючих запитів (додатково до токена CSRF і SameSite): якщо браузер надіслав Origin, він має
 * збігатися з адресою, на яку прийшов запит, або з PUBLIC_URL. Без Origin (curl, CLI) — дозволено.
 */
export function originAllowed(req: Request, config: AppConfig): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  const own = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;
  if (own && host === own) return true;
  try {
    return host === new URL(config.PUBLIC_URL).host;
  } catch {
    return false;
  }
}

export const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
