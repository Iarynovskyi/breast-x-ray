import { createHash } from 'node:crypto';

import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { hashPassword, LOGIN_RE, normalizeLogin, passwordProblem, verifyPassword } from './password';
import { DEFAULT_LANG, isLang, type Lang } from '../i18n/messages';
import { type Role } from './roles';
import { type Session, SessionStore } from './session.store';
import { apiError } from '../common/api-error';

export const LOGIN_FAILED = apiError('AUTH_INVALID_CREDENTIALS', 'Invalid login or password');

export function lockedMessage(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return apiError(
    'AUTH_LOGIN_LOCKED',
    `Too many failed attempts. Sign-in for this login is locked for ${minutes} min. If you forgot the password, contact the administrator.`,
    { minutes },
  );
}

export function ipLimitedMessage(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return apiError(
    'AUTH_IP_LIMITED',
    `Too many failed sign-in attempts from this computer. Try again in ${minutes} min.`,
    { minutes },
  );
}

export interface MeDto {
  user: { id: string; login: string; roles: Role[]; mustChangePassword: boolean; locale: Lang };
  csrfToken: string;
  session: { idleExpiresAt: string; absoluteExpiresAt: string; idleTimeoutSec: number; warnSec: number };
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly sessions: SessionStore,
    private readonly audit: AuditService,
  ) {}

  me(s: Session): MeDto {
    return {
      user: {
        id: s.userId,
        login: s.login,
        roles: s.roles,
        mustChangePassword: s.mustChangePassword,
        locale: s.locale ?? DEFAULT_LANG,
      },
      csrfToken: s.csrf,
      session: {
        idleExpiresAt: new Date(s.idleExpiresAt).toISOString(),
        absoluteExpiresAt: new Date(s.absoluteExpiresAt).toISOString(),
        idleTimeoutSec: Math.round(this.sessions.idleTimeoutMs / 1000),
        warnSec: this.config.SESSION_WARN_SEC,
      },
    };
  }

  private get lockMs(): number {
    return this.config.LOGIN_LOCK_MIN * 60_000;
  }

  private async unknownLoginFailure(login: string): Promise<number | null> {
    const key = [
      this.config.QUEUE_PREFIX,
      'auth',
      'fail',
      createHash('sha256').update(login).digest('hex'),
    ].join(':');
    const n = await this.redis.incr(key);
    if (n === 1) await this.redis.pexpire(key, 24 * 3_600_000);
    if (n === this.config.LOGIN_MAX_ATTEMPTS) await this.redis.pexpire(key, this.lockMs);
    if (n >= this.config.LOGIN_MAX_ATTEMPTS) return Math.max(await this.redis.pttl(key), 1000);
    return null;
  }

  private ipKey(kind: 'fails' | 'block', ip: string): string {
    return [this.config.QUEUE_PREFIX, 'auth', 'ip', kind, ip].join(':');
  }

  private async ipBlockedFor(ip: string | null): Promise<number> {
    if (!ip) return 0;
    const ttl = await this.redis.pttl(this.ipKey('block', ip));
    return ttl > 0 ? ttl : 0;
  }

  private async ipFailure(ip: string | null): Promise<void> {
    if (!ip) return;
    const key = this.ipKey('fails', ip);
    const n = await this.redis.incr(key);
    if (n === 1) await this.redis.pexpire(key, this.config.LOGIN_IP_WINDOW_MIN * 60_000);
    if (n <= this.config.LOGIN_IP_MAX_FAILS) return;
    const blockMs = this.config.LOGIN_IP_BLOCK_MIN * 60_000;
    const first = await this.redis.set(this.ipKey('block', ip), String(n), 'PX', blockMs, 'NX');
    await this.redis.del(key);
    if (first) {
      await this.audit.record({
        action: 'login_rate_limited',
        details: {
          failures: n,
          windowMin: this.config.LOGIN_IP_WINDOW_MIN,
          blockMin: this.config.LOGIN_IP_BLOCK_MIN,
        },
        ip,
      });
    }
  }

  async login(
    rawLogin: string,
    password: string,
    ip: string | null,
  ): Promise<{ token: string; session: Session }> {
    const blocked = await this.ipBlockedFor(ip);
    if (blocked) throw new HttpException(ipLimitedMessage(blocked), HttpStatus.TOO_MANY_REQUESTS);
    try {
      return await this.loginChecked(rawLogin, password, ip);
    } catch (e) {
      if (e instanceof UnauthorizedException || (e instanceof HttpException && e.getStatus() === 429)) {
        await this.ipFailure(ip);
      }
      throw e;
    }
  }

  private async loginChecked(
    rawLogin: string,
    password: string,
    ip: string | null,
  ): Promise<{ token: string; session: Session }> {
    const login = normalizeLogin(rawLogin);
    const user = LOGIN_RE.test(login) ? await this.prisma.user.findUnique({ where: { login } }) : null;
    const now = Date.now();

    if (!user) {
      // Однаковий час і відповідь, щоб не видати, чи існує логін
      await verifyPassword(null, password);
      const lockedFor = await this.unknownLoginFailure(login);
      await this.audit.record({ action: 'login_failed', details: { reason: 'unknown_login' }, ip });
      if (lockedFor) throw new HttpException(lockedMessage(lockedFor), HttpStatus.TOO_MANY_REQUESTS);
      throw new UnauthorizedException(LOGIN_FAILED);
    }

    const actor = { id: user.id, login: user.login };
    if (user.lockedUntil && user.lockedUntil.getTime() > now) {
      await verifyPassword(null, password);
      await this.audit.record({
        action: 'login_failed',
        user: actor,
        objectType: 'user',
        objectId: user.id,
        details: { reason: 'locked' },
        ip,
      });
      throw new HttpException(lockedMessage(user.lockedUntil.getTime() - now), HttpStatus.TOO_MANY_REQUESTS);
    }

    const ok = await verifyPassword(user.passwordHash, password);
    if (!ok) {
      const failed = user.failedLogins + 1;
      const lock = failed >= this.config.LOGIN_MAX_ATTEMPTS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: lock ? 0 : failed, lockedUntil: lock ? new Date(now + this.lockMs) : null },
      });
      await this.audit.record({
        action: 'login_failed',
        user: actor,
        objectType: 'user',
        objectId: user.id,
        details: { reason: 'bad_password', attempt: failed, locked: lock },
        ip,
      });
      if (lock) throw new HttpException(lockedMessage(this.lockMs), HttpStatus.TOO_MANY_REQUESTS);
      throw new UnauthorizedException(LOGIN_FAILED);
    }
    if (!user.isActive) {
      await this.audit.record({
        action: 'login_failed',
        user: actor,
        objectType: 'user',
        objectId: user.id,
        details: { reason: 'disabled' },
        ip,
      });
      throw new UnauthorizedException(LOGIN_FAILED);
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date(now) },
    });
    const created = await this.sessions.create({
      id: user.id,
      login: user.login,
      roles: user.roles,
      mustChangePassword: user.mustChangePassword,
      locale: isLang(user.locale) ? user.locale : DEFAULT_LANG,
      ip,
    });
    await this.audit.record({
      action: 'login',
      user: actor,
      objectType: 'user',
      objectId: user.id,
      details: { roles: user.roles, mustChangePassword: user.mustChangePassword },
      ip,
    });
    return created;
  }

  async logout(s: Session, ip: string | null): Promise<void> {
    if (await this.sessions.destroy(s.key, s.userId)) {
      await this.audit.record({
        action: 'logout',
        user: { id: s.userId, login: s.login },
        objectType: 'user',
        objectId: s.userId,
        ip,
      });
    }
  }

  async changePassword(s: Session, current: string, next: string, ip: string | null): Promise<Session> {
    const user = await this.prisma.user.findUnique({ where: { id: s.userId } });
    if (!user || !user.isActive)
      throw new UnauthorizedException(apiError('UNAUTHENTICATED', 'Sign in required'));
    if (!(await verifyPassword(user.passwordHash, current))) {
      throw new BadRequestException(apiError('PASSWORD_CURRENT_WRONG', 'The current password is wrong'));
    }
    const problem = passwordProblem(next, user.login);
    if (problem) throw new BadRequestException(problem);
    if (next === current) {
      throw new BadRequestException(
        apiError('PASSWORD_SAME', 'The new password must differ from the current one'),
      );
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashPassword(next),
        mustChangePassword: false,
        passwordChangedAt: new Date(),
      },
    });
    const closed = await this.sessions.destroyAllForUser(user.id, s.key);
    await this.audit.record({
      action: 'password_changed',
      user: { id: user.id, login: user.login },
      objectType: 'user',
      objectId: user.id,
      details: { forced: s.mustChangePassword, otherSessionsClosed: closed },
      ip,
    });
    return this.sessions.update(await this.sessions.touch(s), { mustChangePassword: false });
  }

  async setLocale(s: Session, locale: Lang, ip: string | null): Promise<Session> {
    const before = s.locale ?? DEFAULT_LANG;
    await this.prisma.user.update({ where: { id: s.userId }, data: { locale } });
    if (before !== locale) {
      await this.audit.record({
        action: 'locale_changed',
        user: { id: s.userId, login: s.login },
        objectType: 'user',
        objectId: s.userId,
        details: { from: before, to: locale },
        ip,
      });
    }
    return this.sessions.update(s, { locale });
  }
}
