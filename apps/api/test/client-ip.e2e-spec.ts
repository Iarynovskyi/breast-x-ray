/**
 * e2e: справжня IP клієнта за проксі (ручне тестування на macOS, 13.11.2026). api приймає X-Forwarded-For лише від
 * довірених проксі (тут — «localhost» через DNS, як web / viewer у compose); журнал і обмеження входу за IP бачать
 * адресу клієнта, а дві різні IP не блокують одна одну.
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { ensureUser, PASSWORD } from './auth-helpers';
import { testEnv } from './env';

const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/15';
const A = '198.51.100.10';
const B = '198.51.100.20';
const ENV_KEYS = [
  'TRUST_PROXY',
  'TRUST_PROXY_HOSTS',
  'LOGIN_IP_MAX_FAILS',
  'QUEUE_PREFIX',
  'ORTHANC_POLL_ENABLED',
];

let app: INestApplication;
let saved: Record<string, string | undefined>;

const login = (ip: string, user: string, password: string) =>
  request(app.getHttpServer())
    .post('/api/auth/login')
    .set('X-Forwarded-For', ip)
    .send({ login: user, password });

beforeAll(async () => {
  const { appUrl } = testEnv();
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  redis.disconnect();
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: appUrl,
    REDIS_URL,
    QUEUE_PREFIX: 'mediscan-e2e-ip',
    ORTHANC_URL: 'http://127.0.0.1:9',
    ORTHANC_USER: 'e2e',
    ORTHANC_PASSWORD: 'orthanc-secret',
    INFERENCE_URL: 'http://127.0.0.1:9',
    PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
    ORTHANC_POLL_ENABLED: 'false',
    // як у compose: явних IP немає, проксі — за іменем (тут localhost замість web / viewer)
    TRUST_PROXY: '',
    TRUST_PROXY_HOSTS: 'localhost',
    LOGIN_IP_MAX_FAILS: '3',
  });
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  await ensureUser(app, 'ip-doc', ['doctor']);
}, 60_000);

afterAll(async () => {
  await app?.close();
  for (const [k, v] of Object.entries(saved ?? {})) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('IP клієнта за проксі', () => {
  it('невдалі входи з IP A блокують лише A; вхід з IP B працює', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await login(A, `ip-nobody-${i}`, 'wrong-password-123')).status);
    // 3 дозволені невдачі, 4-та перевищує межу (блокування), 5-та вже 429
    expect(codes.slice(0, 4)).toEqual([401, 401, 401, 401]);
    expect(codes[4]).toBe(429);
    await login(A, 'ip-doc', PASSWORD).expect(429);
    await login(B, 'ip-doc', PASSWORD).expect(200);
  });

  it('журнал бачить IP клієнта, а не проксі', async () => {
    const rows = await app.get(PrismaService).auditLog.findMany({
      where: { ip: { in: [A, B] } },
      orderBy: { id: 'asc' },
      select: { action: true, ip: true, login: true },
    });
    expect(rows.filter((r) => r.action === 'login_failed' && r.ip === A).length).toBeGreaterThanOrEqual(4);
    expect(rows).toContainEqual({ action: 'login_rate_limited', ip: A, login: null });
    expect(rows).toContainEqual({ action: 'login', ip: B, login: 'ip-doc' });
    expect(rows.some((r) => r.ip === '127.0.0.1' || r.ip === '::ffff:127.0.0.1')).toBe(false);
  });

  it('ланцюжок X-Forwarded-For: береться найправіша недовірена адреса, підставлена клієнтом ліворуч — ні', async () => {
    await login('203.0.113.9, 198.51.100.30', 'ip-nobody-x', 'wrong-password-123').expect(401);
    const last = await app.get(PrismaService).auditLog.findFirst({
      where: { action: 'login_failed' },
      orderBy: { id: 'desc' },
    });
    expect(last?.ip).toBe('198.51.100.30');
  });
});
