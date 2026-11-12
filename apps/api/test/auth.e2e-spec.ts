/**
 * e2e: вхід, сесії, ролі, CSRF, журнал дій. PostgreSQL (mediscan_test) і Redis (db 15) — справжні, Orthanc і модель —
 * моки. Таблиця «роль × маршрут» — в одному тесті (route-table.ts).
 */
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Redis } from 'ioredis';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { LOGIN_FAILED } from '../src/auth/auth.service';
import { EventsController } from '../src/events/events.controller';
import { EventsService } from '../src/events/events.service';
import { configureApp } from '../src/main';
import { PrismaService } from '../src/prisma/prisma.service';
import { type Client, ensureUser, loginAs, PASSWORD } from './auth-helpers';
import { dbAs } from './db';
import { testEnv } from './env';
import { FakeInference, FakeOrthanc } from './mocks';
import { ROUTES, type RouteCase } from './route-table';

const REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/15';
const BASE_ENV = {
  NODE_ENV: 'test',
  REDIS_URL,
  QUEUE_PREFIX: 'mediscan-e2e-auth',
  ORTHANC_USER: 'e2e',
  ORTHANC_PASSWORD: 'orthanc-secret',
  PATIENT_ID_SECRET: 'e2e-secret-0123456789abcdef',
  ORTHANC_POLL_ENABLED: 'false',
  SESSION_IDLE_MIN: '30',
  SESSION_ABSOLUTE_HOURS: '12',
  SESSION_SWEEP_MS: '60000',
  LOGIN_MAX_ATTEMPTS: '5',
  LOGIN_LOCK_MIN: '15',
};

let orthanc: FakeOrthanc;
let inference: FakeInference;
let app: INestApplication;

async function startApp(env: Record<string, string> = {}): Promise<INestApplication> {
  Object.assign(process.env, BASE_ENV, env);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const a = moduleRef.createNestApplication({ logger: ['error'] });
  configureApp(a);
  await a.listen(0, '127.0.0.1');
  return a;
}

const prisma = () => app.get(PrismaService);
const http = () => request(app.getHttpServer());
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function auditOf(action: string, login?: string) {
  return prisma().auditLog.findMany({
    where: { action: action as never, ...(login ? { login } : {}) },
    orderBy: { id: 'asc' },
  });
}

let doctor: Client;
let technician: Client;
let admin: Client;
let adminDoctor: Client;

beforeAll(async () => {
  const { appUrl } = testEnv();
  orthanc = await new FakeOrthanc(`Basic ${Buffer.from('e2e:orthanc-secret').toString('base64')}`).start();
  inference = await new FakeInference().start();
  Object.assign(process.env, {
    DATABASE_URL: appUrl,
    ORTHANC_URL: orthanc.url,
    INFERENCE_URL: inference.url,
  });
  const redis = new Redis(REDIS_URL);
  await redis.flushdb();
  redis.disconnect();
  EventsController.sessionCheckMs = 200;
  app = await startApp();
  await ensureUser(app, 'doc', ['doctor']);
  await ensureUser(app, 'tech', ['technician']);
  await ensureUser(app, 'adm', ['admin']);
  await ensureUser(app, 'adm-doc', ['admin', 'doctor']);
  doctor = await loginAs(app, 'doc');
  technician = await loginAs(app, 'tech');
  admin = await loginAs(app, 'adm');
  adminDoctor = await loginAs(app, 'adm-doc');
});

afterAll(async () => {
  await app?.close();
  orthanc?.server.close();
  inference?.server.close();
});

describe('вхід', () => {
  it('без входу доступні лише вхід і короткий стан сервісу', async () => {
    const h = await http().get('/api/health').expect(200);
    expect(h.body).toEqual({ status: 'ok' });
    const me = await http().get('/api/auth/me').expect(401);
    expect(me.body.message).toBe('Потрібно увійти');
    await http().get('/api/studies').expect(401);
    await http().get('/api/health/details').expect(401);
    await http().get('/api/docs').expect(200); // Swagger — лише опис API, без даних
  });

  it('успішний вхід: cookie httpOnly + SameSite=Strict, me з ролями, запис у журналі', async () => {
    const res = await http()
      .post('/api/auth/login')
      .send({ login: '  DOC ', password: PASSWORD })
      .expect(200);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^ms_session=[\w-]{40,};/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).not.toContain('Secure'); // HTTP на localhost
    expect(res.body.user).toMatchObject({ login: 'doc', roles: ['doctor'], rolesUk: ['лікар'] });
    expect(res.body.csrfToken).toMatch(/^[\w-]{20,}$/);
    expect(res.body.session.idleTimeoutSec).toBe(1800);
    expect(res.body.session.warnSec).toBe(120);
    const last = (await auditOf('login', 'doc')).at(-1)!;
    expect(last.ip).toMatch(/127\.0\.0\.1/);
    expect(last.objectType).toBe('user');
  });

  it('за HTTPS-проксі (X-Forwarded-Proto: https) cookie має Secure', async () => {
    const res = await http()
      .post('/api/auth/login')
      .set('X-Forwarded-Proto', 'https')
      .send({ login: 'doc', password: PASSWORD })
      .expect(200);
    expect(String(res.headers['set-cookie'])).toContain('Secure');
  });

  it('однакова помилка для невідомого логіна і неправильного пароля; тіло — лише JSON', async () => {
    const a = await http()
      .post('/api/auth/login')
      .send({ login: 'nobody', password: 'whatever-123' })
      .expect(401);
    const b = await http()
      .post('/api/auth/login')
      .send({ login: 'doc', password: 'wrong-password' })
      .expect(401);
    expect(a.body).toEqual(b.body);
    expect(a.body.message).toBe(LOGIN_FAILED);
    await http().post('/api/auth/login').type('form').send({ login: 'doc', password: PASSWORD }).expect(415);
    // у журналі невідомий логін не зберігається
    const unknown = (await auditOf('login_failed')).filter((r) => r.login === null);
    expect(unknown.length).toBeGreaterThan(0);
    expect(JSON.stringify(unknown.map((r) => [r.login, r.details, r.objectId]))).not.toContain('nobody');
  });

  it('вимкнений користувач — та сама помилка', async () => {
    await ensureUser(app, 'gone', ['doctor'], { isActive: false });
    const r = await http().post('/api/auth/login').send({ login: 'gone', password: PASSWORD }).expect(401);
    expect(r.body.message).toBe(LOGIN_FAILED);
    expect((await auditOf('login_failed', 'gone')).at(-1)!.details).toMatchObject({ reason: 'disabled' });
  });

  it('після 5 невдалих спроб логін блокується на 15 хв (і для невідомого логіна так само)', async () => {
    await ensureUser(app, 'victim', ['doctor']);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push(
        (await http().post('/api/auth/login').send({ login: 'victim', password: 'bad-pass-xx' })).status,
      );
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429]);
    const locked = await http()
      .post('/api/auth/login')
      .send({ login: 'victim', password: PASSWORD })
      .expect(429);
    expect(locked.body.message).toMatch(/заблоковано на 15 хв/);

    const ghost: number[] = [];
    for (let i = 0; i < 6; i++) {
      ghost.push(
        (await http().post('/api/auth/login').send({ login: 'ghost-user', password: 'bad-pass-xx' })).status,
      );
    }
    expect(ghost).toEqual([401, 401, 401, 401, 429, 429]);

    // блокування — за логіном, а не за IP: інший користувач з тієї ж адреси входить
    await http().post('/api/auth/login').send({ login: 'doc', password: PASSWORD }).expect(200);
    // строк минув -> вхід працює, лічильник скинуто
    await prisma().user.update({
      where: { login: 'victim' },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    await http().post('/api/auth/login').send({ login: 'victim', password: PASSWORD }).expect(200);
    const u = await prisma().user.findUniqueOrThrow({ where: { login: 'victim' } });
    expect(u.failedLogins).toBe(0);
    expect(
      (await auditOf('login_failed', 'victim')).map((r) => (r.details as { reason: string }).reason),
    ).toEqual(['bad_password', 'bad_password', 'bad_password', 'bad_password', 'bad_password', 'locked']);
  });

  it('вихід: сесія закривається на сервері, cookie видаляється', async () => {
    const c = await loginAs(app, 'doc');
    const res = await c.agent.post('/api/auth/logout').set('X-CSRF-Token', c.csrf).expect(204);
    expect(String(res.headers['set-cookie'])).toMatch(/ms_session=;/);
    await http().get('/api/auth/me').set('Cookie', c.cookie).expect(401);
    expect((await auditOf('logout', 'doc')).length).toBeGreaterThan(0);
  });
});

describe('CSRF і Origin', () => {
  it('змінюючий запит без токена або з чужим — 403; з токеном — 200', async () => {
    const no = await doctor.agent.post('/api/auth/heartbeat').expect(403);
    expect(no.body.code).toBe('CSRF');
    await doctor.agent.post('/api/auth/heartbeat').set('X-CSRF-Token', technician.csrf).expect(403);
    await doctor.agent.post('/api/auth/heartbeat').set('X-CSRF-Token', doctor.csrf).expect(200);
  });

  it('запит з іншого сайту (Origin) — 403, з того самого — дозволено', async () => {
    const bad = await doctor.agent
      .post('/api/auth/heartbeat')
      .set('X-CSRF-Token', doctor.csrf)
      .set('Origin', 'https://evil.example')
      .expect(403);
    expect(bad.body.code).toBe('BAD_ORIGIN');
    const { port } = app.getHttpServer().address();
    await doctor.agent
      .post('/api/auth/heartbeat')
      .set('X-CSRF-Token', doctor.csrf)
      .set('Origin', `http://127.0.0.1:${port}`)
      .expect(200);
    await http()
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ login: 'doc', password: PASSWORD })
      .expect(403);
  });

  it('GET не потребує токена', async () => {
    await doctor.agent.get('/api/auth/me').expect(200);
  });
});

describe('зміна пароля', () => {
  it('помилки: неправильний поточний, короткий, такий самий', async () => {
    await ensureUser(app, 'pw-user', ['doctor']);
    const c = await loginAs(app, 'pw-user');
    const post = (body: object) => c.agent.post('/api/auth/password').set('X-CSRF-Token', c.csrf).send(body);
    expect(
      (await post({ currentPassword: 'nope-nope-nope', newPassword: 'new-pass-12345' }).expect(400)).body
        .message,
    ).toBe('Поточний пароль неправильний');
    expect((await post({ currentPassword: PASSWORD, newPassword: 'short' }).expect(400)).body.message).toBe(
      'Пароль має містити щонайменше 10 символів',
    );
    await post({ currentPassword: PASSWORD, newPassword: PASSWORD }).expect(400);
  });

  it('успіх: інші сесії закриваються, поточна лишається; запис у журналі', async () => {
    await ensureUser(app, 'pw-user2', ['doctor']);
    const a = await loginAs(app, 'pw-user2');
    const b = await loginAs(app, 'pw-user2');
    await a.agent
      .post('/api/auth/password')
      .set('X-CSRF-Token', a.csrf)
      .send({ currentPassword: PASSWORD, newPassword: 'brand-new-pass-1' })
      .expect(200);
    await a.agent.get('/api/auth/me').expect(200);
    await b.agent.get('/api/auth/me').expect(401);
    await http().post('/api/auth/login').send({ login: 'pw-user2', password: PASSWORD }).expect(401);
    await http()
      .post('/api/auth/login')
      .send({ login: 'pw-user2', password: 'brand-new-pass-1' })
      .expect(200);
    const rec = (await auditOf('password_changed', 'pw-user2')).at(-1)!;
    expect(rec.details).toMatchObject({ forced: false, otherSessionsClosed: 1 });
  });

  it('після скидання адміном — доступ лише до me / зміни пароля, доки пароль не змінено', async () => {
    await ensureUser(app, 'must', ['doctor'], { mustChangePassword: true });
    const c = await loginAs(app, 'must');
    expect((await c.agent.get('/api/auth/me').expect(200)).body.user.mustChangePassword).toBe(true);
    const blocked = await c.agent.get('/api/studies').expect(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    await http().get('/api/auth/check?role=doctor').set('Cookie', c.cookie).expect(403);
    const me = await c.agent
      .post('/api/auth/password')
      .set('X-CSRF-Token', c.csrf)
      .send({ currentPassword: PASSWORD, newPassword: 'changed-pass-77' })
      .expect(200);
    expect(me.body.user.mustChangePassword).toBe(false);
    await c.agent.get('/api/studies').expect(200);
    expect((await auditOf('password_changed', 'must')).at(-1)!.details).toMatchObject({ forced: true });
  });
});

describe('ролі', () => {
  it('таблиця «роль × маршрут»: 401 без входу, 403 без ролі, доступ — з роллю', async () => {
    const clients: Record<string, Client | null> = {
      anonymous: null,
      doctor,
      technician,
      admin,
      'admin+doctor': adminDoctor,
    };
    const victim = await ensureUser(app, 'route-victim', ['technician']);
    const failures: string[] = [];
    for (const r of ROUTES) {
      for (const [who, c] of Object.entries(clients)) {
        const path = r.path.replace(':user', victim);
        let req = http()[r.method](path);
        if (c) req = req.set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf);
        if (r.body) req = req.send(r.body);
        const status = (await req).status;
        const expected = expectedStatus(r, who);
        const ok = expected === 'allowed' ? status !== 401 && status !== 403 : status === expected;
        if (!ok)
          failures.push(`${who} ${r.method.toUpperCase()} ${r.path}: ${status}, очікувалось ${expected}`);
      }
    }
    expect(failures).toEqual([]);
    // адмін-дії вище змінювали route-victim — повертаємо
    await ensureUser(app, 'route-victim', ['technician']);
  });

  it('лаборант бачить статуси без результатів моделі', async () => {
    const p = await prisma().patient.create({ data: { idHash: 'tech-test-hash' } });
    await prisma().study.create({
      data: {
        patientId: p.id,
        orthancId: 'tech-orthanc-1',
        studyInstanceUid: '1.2.3.tech',
        status: 'done',
        risk: 'high',
        sortRank: 1,
      },
    });
    const list = (await technician.agent.get('/api/studies').expect(200)).body;
    expect(list.items[0]).toMatchObject({
      status: 'done',
      risk: null,
      riskLabel: null,
      triage: null,
      findings: [],
    });
    const sum = (await technician.agent.get('/api/studies/summary').expect(200)).body;
    expect(sum.byRisk).toBeNull();
    expect((await doctor.agent.get('/api/studies').expect(200)).body.items[0].risk).toBe('high');
    // фільтр ризику для лаборанта ігнорується (інакше видав би ризик)
    expect((await technician.agent.get('/api/studies?risk=low').expect(200)).body.total).toBe(list.total);
    await technician.agent.get(`/api/studies/${list.items[0].id}`).expect(403);
  });

  it('/api/auth/check для проксі OHIF: 401 / 403 / 204', async () => {
    await http().get('/api/auth/check?role=doctor').expect(401);
    await http().get('/api/auth/check?role=doctor').set('Cookie', technician.cookie).expect(403);
    await http().get('/api/auth/check?role=doctor').set('Cookie', admin.cookie).expect(403);
    const ok = await http().get('/api/auth/check?role=doctor').set('Cookie', doctor.cookie).expect(204);
    expect(ok.headers['cache-control']).toBe('no-store');
  });
});

describe('SSE з сесією', () => {
  async function readEvents(c: Client, until: (text: string) => boolean, act: () => void | Promise<void>) {
    const { port } = app.getHttpServer().address();
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/api/events`, {
      signal: ctrl.signal,
      headers: { Cookie: c.cookie },
    });
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    await act();
    let text = '';
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return { text, closed: true };
      text += dec.decode(value);
      if (until(text)) {
        ctrl.abort();
        return { text, closed: false };
      }
    }
  }

  it('без входу — 401', async () => {
    const { port } = app.getHttpServer().address();
    expect((await fetch(`http://127.0.0.1:${port}/api/events`)).status).toBe(401);
  });

  it('лаборант отримує події без ризику, лікар — з ризиком', async () => {
    const emit = () =>
      app
        .get(EventsService)
        .emit({ type: 'study.analyzed', studyId: 's1', number: 7, status: 'done', risk: 'high' });
    const t = await readEvents(technician, (x) => x.includes('study.analyzed'), emit);
    expect(t.text).toContain('"risk":null');
    const d = await readEvents(doctor, (x) => x.includes('study.analyzed'), emit);
    expect(d.text).toContain('"risk":"high"');
  });

  it('після виходу потік закривається', async () => {
    const c = await loginAs(app, 'doc');
    const r = await readEvents(
      c,
      () => false,
      async () => {
        await c.agent.post('/api/auth/logout').set('X-CSRF-Token', c.csrf).expect(204);
      },
    );
    expect(r.closed).toBe(true);
  });
});

describe('адміністратор: користувачі', () => {
  it('створення з тимчасовим паролем, скидання, вимкнення — і все в журналі', async () => {
    const created = await admin.agent
      .post('/api/users')
      .set('X-CSRF-Token', admin.csrf)
      .send({ login: 'Radiolog1', roles: ['doctor'] })
      .expect(201);
    expect(created.body.user).toMatchObject({
      login: 'radiolog1',
      roles: ['doctor'],
      mustChangePassword: true,
    });
    const temp = created.body.temporaryPassword as string;
    expect(temp).toHaveLength(16);
    await admin.agent
      .post('/api/users')
      .set('X-CSRF-Token', admin.csrf)
      .send({ login: 'radiolog1', roles: ['doctor'] })
      .expect(409);
    await admin.agent
      .post('/api/users')
      .set('X-CSRF-Token', admin.csrf)
      .send({ login: 'r2', roles: ['nurse'] })
      .expect(400);

    const r1 = await loginAs(app, 'radiolog1', temp);
    const id = created.body.user.id as string;
    const reset = await admin.agent
      .post(`/api/users/${id}/reset-password`)
      .set('X-CSRF-Token', admin.csrf)
      .expect(200);
    await r1.agent.get('/api/auth/me').expect(401); // сесію закрито
    const r2 = await loginAs(app, 'radiolog1', reset.body.temporaryPassword as string);
    expect((await r2.agent.get('/api/auth/me')).body.user.mustChangePassword).toBe(true);

    await admin.agent.post(`/api/users/${id}/disable`).set('X-CSRF-Token', admin.csrf).expect(200);
    await r2.agent.get('/api/auth/me').expect(401);
    await http()
      .post('/api/auth/login')
      .send({ login: 'radiolog1', password: reset.body.temporaryPassword })
      .expect(401);
    const selfId = (await admin.agent.get('/api/auth/me')).body.user.id as string;
    await admin.agent.post(`/api/users/${selfId}/disable`).set('X-CSRF-Token', admin.csrf).expect(400);

    const list = (await admin.agent.get('/api/users').expect(200)).body as {
      login: string;
      isActive: boolean;
    }[];
    expect(list.find((u) => u.login === 'radiolog1')?.isActive).toBe(false);
    expect(JSON.stringify(list)).not.toMatch(/passwordHash|argon2/);
    for (const action of ['user_created', 'password_reset', 'user_disabled']) {
      const rows = await prisma().auditLog.findMany({ where: { action: action as never, objectId: id } });
      expect(rows.length).toBeGreaterThan(0);
      expect(rows[0].login).toBe('adm');
    }
  });
});

describe('журнал дій', () => {
  it('GET /api/audit: фільтри й пагінація, новіші спочатку', async () => {
    const all = (await admin.agent.get('/api/audit?pageSize=5').expect(200)).body;
    expect(all.items).toHaveLength(5);
    expect(all.total).toBeGreaterThan(5);
    expect(Number(all.items[0].id)).toBeGreaterThan(Number(all.items[4].id));
    const logins = (await admin.agent.get('/api/audit?action=login&login=doc&pageSize=500').expect(200)).body;
    expect(
      logins.items.every((r: { action: string; login: string }) => r.action === 'login' && r.login === 'doc'),
    ).toBe(true);
    const page2 = (await admin.agent.get('/api/audit?pageSize=5&page=2').expect(200)).body;
    expect(page2.items[0].id).not.toBe(all.items[0].id);
    await admin.agent.get('/api/audit?action=hack').expect(400);
  });

  it('у API немає оновлення чи видалення записів', async () => {
    await admin.agent.delete('/api/audit/1').set('X-CSRF-Token', admin.csrf).expect(404);
    await admin.agent.patch('/api/audit/1').set('X-CSRF-Token', admin.csrf).send({}).expect(404);
  });

  it('роль api (mediscan_app): лише SELECT / INSERT на журнал, тригер не зняти', async () => {
    // api в тестах працює саме під mediscan_app
    const [{ current_user: who }] =
      await prisma().$queryRawUnsafe<{ current_user: string }[]>('SELECT current_user');
    expect(who).toBe('mediscan_app');
    const denied = /permission denied|must be owner|недостатньо прав|має бути власником/i;
    await expect(prisma().$executeRawUnsafe(`UPDATE audit_log SET login = 'x'`)).rejects.toThrow(denied);
    await expect(prisma().$executeRawUnsafe('DELETE FROM audit_log')).rejects.toThrow(denied);
    await expect(prisma().$executeRawUnsafe('TRUNCATE audit_log')).rejects.toThrow(denied);
    await expect(prisma().auditLog.deleteMany({})).rejects.toThrow();
    await expect(
      prisma().$executeRawUnsafe('DROP TRIGGER audit_log_no_update_delete ON audit_log'),
    ).rejects.toThrow(denied);
    await expect(
      prisma().$executeRawUnsafe('ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update_delete'),
    ).rejects.toThrow(denied);
    await expect(prisma().$executeRawUnsafe('DROP FUNCTION audit_log_append_only() CASCADE')).rejects.toThrow(
      denied,
    );
    await expect(prisma().$executeRawUnsafe('ALTER ROLE mediscan_app SUPERUSER')).rejects.toThrow(denied);
    // інші таблиці — звичайна робота api
    await expect(prisma().$queryRawUnsafe('SELECT count(*) FROM audit_log')).resolves.toBeDefined();
    await expect(prisma().$queryRawUnsafe('SELECT * FROM "_prisma_migrations"')).rejects.toThrow(denied);
    // тригер діє й для власника: навіть міграція не змінить записи мовчки
    const owner = dbAs('owner');
    try {
      await expect(owner.$executeRawUnsafe(`UPDATE audit_log SET login = 'x'`)).rejects.toThrow(
        /лише для додавання/,
      );
      await expect(owner.$executeRawUnsafe('TRUNCATE audit_log')).rejects.toThrow(/лише для додавання/);
    } finally {
      await owner.$disconnect();
    }
  });

  it('у журналі немає паролів і токенів', async () => {
    const rows = await prisma().auditLog.findMany();
    const text = JSON.stringify(rows, (_, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
    expect(text).not.toContain(PASSWORD);
    expect(text).not.toContain(doctor.csrf);
    expect(text).not.toContain(doctor.cookie.split('=')[1]);
  });
});

describe('тайм-аут сесії', () => {
  afterAll(async () => {
    await app.close();
    app = await startApp();
  });

  it('неактивність: GET не продовжує, heartbeat продовжує; прострочена сесія — 401 і session_expired', async () => {
    await app.close();
    app = await startApp({ SESSION_IDLE_MIN: '0.03', SESSION_SWEEP_MS: '60000' }); // 1.8 с
    const c = await loginAs(app, 'doc');
    expect((await c.agent.get('/api/auth/me').expect(200)).body.session.idleTimeoutSec).toBe(2);
    await sleep(1000);
    await c.agent.post('/api/auth/heartbeat').set('X-CSRF-Token', c.csrf).expect(200);
    await sleep(1000);
    await c.agent.get('/api/auth/me').expect(200); // 2 с від входу, але 1 с від активності
    await sleep(1200);
    const r = await c.agent.get('/api/studies').expect(401); // лише GET після heartbeat -> минуло 2.2 с
    expect(r.body.code).toBe('UNAUTHENTICATED');
    const rec = (await auditOf('session_expired', 'doc')).at(-1)!;
    expect(rec.details).toMatchObject({ reason: 'idle' });
  });

  it('фоновий обхід закриває сесію, навіть якщо користувач не повернувся', async () => {
    await app.close();
    app = await startApp({ SESSION_IDLE_MIN: '0.01', SESSION_SWEEP_MS: '1000' }); // 0.6 с
    const before = (await auditOf('session_expired', 'tech')).length;
    await loginAs(app, 'tech');
    await sleep(2500);
    expect((await auditOf('session_expired', 'tech')).length).toBe(before + 1);
  });

  it('абсолютний строк: сесія закривається навіть за активності', async () => {
    await app.close();
    app = await startApp({ SESSION_ABSOLUTE_HOURS: '0.0004', SESSION_SWEEP_MS: '60000' }); // 1.44 с
    const c = await loginAs(app, 'doc');
    for (let i = 0; i < 3; i++) {
      await sleep(400);
      await c.agent.post('/api/auth/heartbeat').set('X-CSRF-Token', c.csrf).expect(200);
    }
    await sleep(500);
    await c.agent.post('/api/auth/heartbeat').set('X-CSRF-Token', c.csrf).expect(401);
    expect((await auditOf('session_expired', 'doc')).at(-1)!.details).toMatchObject({ reason: 'absolute' });
  });
});

describe('обмеження входу за IP', () => {
  it('понад 30 невдалих входів з однієї IP за 15 хв -> 429 для цієї IP, запис login_rate_limited', async () => {
    // api довіряє X-Forwarded-For від loopback (nginx), тож IP імітуємо заголовком
    const ip = '203.0.113.7';
    const from = (addr: string) => http().post('/api/auth/login').set('X-Forwarded-For', addr);
    for (let i = 0; i < 31; i++) {
      // щоразу інший неіснуючий логін: блокування логіна (5 спроб) не спрацьовує, лише лічильник IP
      await from(ip)
        .send({ login: `nobody-${i}`, password: 'wrong-password' })
        .expect(401);
    }
    const blocked = await from(ip).send({ login: 'doc', password: PASSWORD }).expect(429);
    expect(blocked.body.message).toMatch(/з цього комп'ютера.*15 хв/);
    // інша IP не зачеплена
    await from('203.0.113.8').send({ login: 'doc', password: PASSWORD }).expect(200);
    const rows = await prisma().auditLog.findMany({ where: { action: 'login_rate_limited' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ip, userId: null, login: null });
    expect(rows[0].details).toMatchObject({ failures: 31, windowMin: 15, blockMin: 15 });
    // повторні спроби під час блокування не множать записи
    await from(ip).send({ login: 'nobody-x', password: 'x' }).expect(429);
    expect(await prisma().auditLog.count({ where: { action: 'login_rate_limited' } })).toBe(1);
  });
});

function expectedStatus(r: RouteCase, who: string): 'allowed' | 401 | 403 {
  if (r.public) return 'allowed';
  if (who === 'anonymous') return 401;
  if (!r.roles) return 'allowed';
  const roles = who === 'admin+doctor' ? ['admin', 'doctor'] : [who];
  return roles.some((x) => r.roles!.includes(x as never)) ? 'allowed' : 403;
}
