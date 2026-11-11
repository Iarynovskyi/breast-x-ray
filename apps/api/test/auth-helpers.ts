import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type TestAgent from 'supertest/lib/agent';

import { hashPassword } from '../src/auth/password';
import type { Role } from '../src/auth/roles';
import { PrismaService } from '../src/prisma/prisma.service';

export const PASSWORD = 'e2e-Password-123';

/** Створює (або перезаписує) користувача прямо в БД. */
export async function ensureUser(
  app: INestApplication,
  login: string,
  roles: Role[],
  opts: { password?: string; mustChangePassword?: boolean; isActive?: boolean } = {},
): Promise<string> {
  const prisma = app.get(PrismaService);
  const data = {
    roles,
    passwordHash: await hashPassword(opts.password ?? PASSWORD),
    mustChangePassword: opts.mustChangePassword ?? false,
    isActive: opts.isActive ?? true,
    failedLogins: 0,
    lockedUntil: null,
  };
  const u = await prisma.user.upsert({ where: { login }, update: data, create: { login, ...data } });
  return u.id;
}

export interface Client {
  agent: TestAgent;
  csrf: string;
  cookie: string;
  login: string;
}

/** Вхід через API: агент із cookie сесії + токен CSRF для змінюючих запитів. */
export async function loginAs(app: INestApplication, login: string, password = PASSWORD): Promise<Client> {
  const agent = request.agent(app.getHttpServer());
  const res = await agent.post('/api/auth/login').send({ login, password });
  if (res.status !== 200) throw new Error(`вхід ${login}: ${res.status} ${JSON.stringify(res.body)}`);
  const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  return { agent, csrf: res.body.csrfToken as string, cookie, login };
}
