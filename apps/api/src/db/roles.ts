import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../generated/prisma/client';

/**
 * Ролі PostgreSQL (фаза 3):
 *  - mediscan_owner — власник БД і всіх об'єктів, виконує міграції (сервіс migrate у compose);
 *  - mediscan_app — під ним працює api: SELECT / INSERT / UPDATE / DELETE на робочих таблицях, на audit_log — лише
 *    SELECT / INSERT. Власником нічого не є, тож не може зняти чи вимкнути тригер журналу, змінити таблиці або
 *    очистити журнал (TRUNCATE не видано ніде).
 * Суперкористувач з образу postgres (POSTGRES_USER) потрібен лише для створення ролей і передачі власності.
 */
export const OWNER_ROLE = 'mediscan_owner';
export const APP_ROLE = 'mediscan_app';

/** Таблиці, де api може лише читати й додавати. */
export const APPEND_ONLY_TABLES = ['audit_log'];

function client(url: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`;
const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** Та сама адреса БД, але інший користувач і пароль. */
export function urlAs(url: string, user: string, password: string, database?: string): string {
  const u = new URL(url);
  u.username = encodeURIComponent(user);
  u.password = encodeURIComponent(password);
  if (database) u.pathname = `/${database}`;
  return u.toString();
}

function checkPassword(name: string, value: string | undefined): string {
  if (!value || value.length < 12)
    throw new Error(`${name}: задайте пароль ролі БД (щонайменше 12 символів)`);
  return value;
}

/**
 * Від суперкористувача, підключеного до цільової БД: ролі (створити або оновити пароль), власник БД, передача
 * власності на вже створені об'єкти (таблиці, послідовності, типи, функції) ролі mediscan_owner. Ідемпотентно.
 */
export async function setupRoles(adminUrl: string, passwords: { owner: string; app: string }): Promise<void> {
  const owner = checkPassword('POSTGRES_OWNER_PASSWORD', passwords.owner);
  const app = checkPassword('POSTGRES_APP_PASSWORD', passwords.app);
  const db = client(adminUrl);
  try {
    const [{ current_database: database }] =
      await db.$queryRawUnsafe<{ current_database: string }[]>('SELECT current_database()');
    for (const [role, pass] of [
      [OWNER_ROLE, owner],
      [APP_ROLE, app],
    ] as const) {
      const exists = await db.$queryRawUnsafe<unknown[]>(`SELECT 1 FROM pg_roles WHERE rolname = $1`, role);
      const opts = `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD ${literal(pass)}`;
      await db.$executeRawUnsafe(`${exists.length ? 'ALTER' : 'CREATE'} ROLE ${ident(role)} ${opts}`);
    }
    await db.$executeRawUnsafe(`ALTER DATABASE ${ident(database)} OWNER TO ${ident(OWNER_ROLE)}`);
    await db.$executeRawUnsafe(`REVOKE ALL ON DATABASE ${ident(database)} FROM PUBLIC`);
    await db.$executeRawUnsafe(
      `GRANT CONNECT, TEMPORARY ON DATABASE ${ident(database)} TO ${ident(APP_ROLE)}`,
    );
    await db.$executeRawUnsafe(`ALTER SCHEMA public OWNER TO ${ident(OWNER_ROLE)}`);
    await db.$executeRawUnsafe(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
    // власність на об'єкти, створені раніше суперкористувачем (до фази 3 api і міграції працювали під ним)
    await db.$executeRawUnsafe(`
      DO $$
      DECLARE r record;
      BEGIN
        FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
                   AND pg_get_userbyid(c.relowner) <> '${OWNER_ROLE}' LOOP
          EXECUTE format('ALTER TABLE public.%I OWNER TO ${OWNER_ROLE}', r.relname);
        END LOOP;
        -- послідовності, не прив'язані до стовпця (прив'язані змінили власника разом із таблицею)
        FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = 'public' AND c.relkind = 'S'
                   AND pg_get_userbyid(c.relowner) <> '${OWNER_ROLE}'
                   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a', 'i')) LOOP
          EXECUTE format('ALTER SEQUENCE public.%I OWNER TO ${OWNER_ROLE}', r.relname);
        END LOOP;
        FOR r IN SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE n.nspname = 'public' AND t.typtype = 'e'
                   AND pg_get_userbyid(t.typowner) <> '${OWNER_ROLE}' LOOP
          EXECUTE format('ALTER TYPE public.%I OWNER TO ${OWNER_ROLE}', r.typname);
        END LOOP;
        FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND pg_get_userbyid(p.proowner) <> '${OWNER_ROLE}' LOOP
          EXECUTE format('ALTER FUNCTION %s OWNER TO ${OWNER_ROLE}', r.sig);
        END LOOP;
      END $$`);
  } finally {
    await db.$disconnect();
  }
}

/** prisma migrate deploy від імені власника. Повертає вивід Prisma. */
export function migrate(ownerUrl: string, apiRoot = resolve(__dirname, '..', '..')): string {
  const bin = resolve(
    apiRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'prisma.cmd' : 'prisma',
  );
  try {
    return execFileSync(bin, ['migrate', 'deploy'], {
      cwd: apiRoot,
      env: { ...process.env, DATABASE_URL: ownerUrl },
      stdio: 'pipe',
      shell: process.platform === 'win32',
    }).toString();
  } catch (e) {
    const err = e as { stdout?: Buffer; stderr?: Buffer; message: string };
    throw new Error(
      `prisma migrate deploy: ${err.stderr?.toString() || err.stdout?.toString() || err.message}`,
      {
        cause: e,
      },
    );
  }
}

/**
 * Від власника, після кожної міграції: права mediscan_app на всі таблиці й послідовності; журнал — лише читання й
 * додавання; таблиця міграцій Prisma — без доступу.
 */
export async function grantApp(ownerUrl: string): Promise<void> {
  const db = client(ownerUrl);
  try {
    const app = ident(APP_ROLE);
    await db.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${app}`);
    // без попереднього REVOKE ALL: api може працювати під час повторного запуску migrate, права не мають зникати
    await db.$executeRawUnsafe(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${app}`,
    );
    await db.$executeRawUnsafe(
      `REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM ${app}`,
    );
    await db.$executeRawUnsafe(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${app}`);
    await db.$executeRawUnsafe(`REVOKE ALL ON TABLE "_prisma_migrations" FROM ${app}`);
    for (const t of APPEND_ONLY_TABLES) {
      await db.$executeRawUnsafe(`REVOKE UPDATE, DELETE ON TABLE ${ident(t)} FROM ${app}`);
    }
  } finally {
    await db.$disconnect();
  }
}

/** Повне налаштування: ролі -> міграції -> права. adminUrl — суперкористувач, підключений до цільової БД. */
export async function setupDatabase(
  adminUrl: string,
  passwords: { owner: string; app: string },
  log: (s: string) => void = () => undefined,
): Promise<{ ownerUrl: string; appUrl: string }> {
  await setupRoles(adminUrl, passwords);
  log(`Ролі ${OWNER_ROLE} і ${APP_ROLE} готові`);
  const ownerUrl = urlAs(adminUrl, OWNER_ROLE, passwords.owner);
  log(migrate(ownerUrl).trim());
  await grantApp(ownerUrl);
  log(
    `Права ${APP_ROLE}: робочі таблиці — читання і запис; ${APPEND_ONLY_TABLES.join(', ')} — лише SELECT / INSERT`,
  );
  return { ownerUrl, appUrl: urlAs(adminUrl, APP_ROLE, passwords.app) };
}
