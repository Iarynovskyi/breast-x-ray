import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { RedisService } from '../redis/redis.service';
import type { Role } from './roles';
import { DEFAULT_LANG, type Lang } from '../i18n/messages';

export interface SessionData {
  userId: string;
  login: string;
  roles: Role[];
  csrf: string;
  mustChangePassword: boolean;
  locale?: Lang;
  createdAt: number;
  lastSeen: number;
  ip: string | null;
}

export interface Session extends SessionData {
  key: string;
  idleExpiresAt: number;
  absoluteExpiresAt: number;
}

export type ExpiryReason = 'idle' | 'absolute';

type RedisLike = Pick<RedisService, 'smembers' | 'multi'>;

export async function revokeUserSessions(
  redis: RedisLike,
  prefix: string,
  userId: string,
  except?: string,
): Promise<number> {
  const k = (...parts: string[]) => [prefix, 'sess', ...parts].join(':');
  const keys = await redis.smembers(k('user', userId));
  let n = 0;
  for (const key of keys) {
    if (key === except) continue;
    const res = await redis.multi().del(k(key)).zrem(k('deadlines'), key).srem(k('user', userId), key).exec();
    if (Number(res?.[0]?.[1] ?? 0) === 1) n++;
  }
  return n;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

@Injectable()
export class SessionStore implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Sessions');
  private readonly idleMs: number;
  private readonly absoluteMs: number;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
  ) {
    this.idleMs = config.SESSION_IDLE_MIN * 60_000;
    this.absoluteMs = config.SESSION_ABSOLUTE_HOURS * 3_600_000;
  }

  private k(...parts: string[]): string {
    return [this.config.QUEUE_PREFIX, 'sess', ...parts].join(':');
  }

  onModuleInit(): void {
    this.timer = setInterval(() => void this.sweep(), this.config.SESSION_SWEEP_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  get idleTimeoutMs(): number {
    return this.idleMs;
  }

  private view(key: string, d: SessionData): Session {
    return {
      ...d,
      key,
      idleExpiresAt: d.lastSeen + this.idleMs,
      absoluteExpiresAt: d.createdAt + this.absoluteMs,
    };
  }

  private deadline(d: SessionData): number {
    return Math.min(d.lastSeen + this.idleMs, d.createdAt + this.absoluteMs);
  }

  private async write(key: string, d: SessionData): Promise<void> {
    const ttlMs = d.createdAt + this.absoluteMs - Date.now() + 3_600_000;
    await this.redis
      .multi()
      .set(this.k(key), JSON.stringify(d), 'PX', Math.max(ttlMs, 1000))
      .zadd(this.k('deadlines'), this.deadline(d), key)
      .sadd(this.k('user', d.userId), key)
      .exec();
  }

  async create(user: {
    id: string;
    login: string;
    roles: Role[];
    mustChangePassword: boolean;
    locale?: Lang;
    ip: string | null;
  }): Promise<{ token: string; session: Session }> {
    const token = randomBytes(32).toString('base64url');
    const key = sha256(token);
    const now = Date.now();
    const d: SessionData = {
      userId: user.id,
      login: user.login,
      roles: user.roles,
      csrf: randomBytes(24).toString('base64url'),
      mustChangePassword: user.mustChangePassword,
      locale: user.locale ?? DEFAULT_LANG,
      createdAt: now,
      lastSeen: now,
      ip: user.ip,
    };
    await this.write(key, d);
    return { token, session: this.view(key, d) };
  }

  async get(token: string | undefined): Promise<Session | null> {
    if (!token || token.length > 128) return null;
    const key = sha256(token);
    const raw = await this.redis.get(this.k(key));
    if (!raw) return null;
    const d = JSON.parse(raw) as SessionData;
    const now = Date.now();
    if (now >= this.deadline(d)) {
      await this.expire(key, d);
      return null;
    }
    return this.view(key, d);
  }

  async alive(key: string): Promise<boolean> {
    const score = await this.redis.zscore(this.k('deadlines'), key);
    return score !== null && Number(score) > Date.now();
  }

  async touch(s: Session, minIntervalMs = 0): Promise<Session> {
    const now = Date.now();
    if (now - s.lastSeen < minIntervalMs) return s;
    const d: SessionData = { ...this.data(s), lastSeen: now };
    await this.write(s.key, d);
    return this.view(s.key, d);
  }

  async update(
    s: Session,
    patch: Partial<Pick<SessionData, 'mustChangePassword' | 'locale'>>,
  ): Promise<Session> {
    const d: SessionData = { ...this.data(s), ...patch };
    await this.write(s.key, d);
    return this.view(s.key, d);
  }

  private data(s: Session): SessionData {
    return {
      userId: s.userId,
      login: s.login,
      roles: s.roles,
      csrf: s.csrf,
      mustChangePassword: s.mustChangePassword,
      locale: s.locale,
      createdAt: s.createdAt,
      lastSeen: s.lastSeen,
      ip: s.ip,
    };
  }

  async destroy(key: string, userId?: string): Promise<boolean> {
    const res = await this.redis
      .multi()
      .del(this.k(key))
      .zrem(this.k('deadlines'), key)
      .srem(this.k('user', userId ?? '-'), key)
      .exec();
    return Number(res?.[0]?.[1] ?? 0) === 1;
  }

  destroyAllForUser(userId: string, except?: string): Promise<number> {
    return revokeUserSessions(this.redis, this.config.QUEUE_PREFIX, userId, except);
  }

  private async expire(key: string, d: SessionData): Promise<void> {
    if (!(await this.destroy(key, d.userId))) return;
    const reason: ExpiryReason = Date.now() >= d.createdAt + this.absoluteMs ? 'absolute' : 'idle';
    await this.audit.record({
      action: 'session_expired',
      user: { id: d.userId, login: d.login },
      objectType: 'user',
      objectId: d.userId,
      details: { reason, idleMinutes: this.config.SESSION_IDLE_MIN },
      ip: d.ip,
    });
  }

  async sweep(): Promise<number> {
    let n = 0;
    try {
      const due = await this.redis.zrangebyscore(this.k('deadlines'), '-inf', Date.now(), 'LIMIT', 0, 500);
      for (const key of due) {
        const raw = await this.redis.get(this.k(key));
        if (!raw) {
          await this.redis.zrem(this.k('deadlines'), key);
          continue;
        }
        await this.expire(key, JSON.parse(raw) as SessionData);
        n++;
      }
    } catch (e) {
      this.log.warn(`обхід сесій: ${(e as Error).message}`);
    }
    return n;
  }
}
