/**
 * Керування користувачами з командного рядка (перший адміністратор, скидання пароля, блокування).
 *
 *   pnpm --filter @mediscan/api user:create --login admin --role admin
 *   pnpm --filter @mediscan/api user:reset-password --login radiolog1
 *   pnpm --filter @mediscan/api user:disable --login radiolog1
 *   docker compose exec api node dist/cli/users.js create --login admin --role admin   # у контейнері
 *
 * Пароль: інтерактивно (двічі, без відлуння), з --password-stdin (перший рядок stdin) або генерується (--generate,
 * або коли немає терміналу) і друкується ОДИН раз. Згенерований / скинутий пароль треба змінити при першому вході.
 * Паролів за замовчуванням немає.
 */
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

import { PrismaPg } from '@prisma/adapter-pg';
import { Redis } from 'ioredis';

import { generatePassword, hashPassword, LOGIN_RE, normalizeLogin, passwordProblem } from '../auth/password';
import { ROLE_LABEL_UK, type Role, ROLES } from '../auth/roles';
import { revokeUserSessions } from '../auth/session.store';
import { databaseUrl, loadEnvFiles } from '../config/env-files';
import { type AuditAction, PrismaClient } from '../generated/prisma/client';
import { redisOptions } from '../redis/redis.service';

const USAGE = `Використання: users <команда> [параметри]
  create          --login <логін> --role <doctor|technician|admin> [--role …] [--generate | --password-stdin] [--must-change] [--update]
  reset-password  --login <логін> [--password-stdin]
  disable         --login <логін>
  enable          --login <логін>
  list`;

class CliError extends Error {}

function readStdinLine(): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c: string) => (data += c));
    process.stdin.on('end', () => resolve(data.split(/\r?\n/)[0] ?? ''));
    process.stdin.on('error', reject);
  });
}

/** Запит пароля без відлуння символів. */
function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let muted = false;
    out._writeToOutput = (s: string) => {
      if (!muted) out.output.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

async function obtainPassword(
  login: string,
  opts: { generate: boolean; stdin: boolean },
): Promise<{ password: string; generated: boolean }> {
  if (opts.stdin) return { password: await readStdinLine(), generated: false };
  if (opts.generate || !process.stdin.isTTY) return { password: generatePassword(), generated: true };
  for (;;) {
    const a = await promptHidden('Пароль (≥ 10 символів): ');
    const problem = passwordProblem(a, login);
    if (problem) {
      console.error(problem);
      continue;
    }
    const b = await promptHidden('Повторіть пароль: ');
    if (a !== b) {
      console.error('Паролі не збігаються');
      continue;
    }
    return { password: a, generated: false };
  }
}

function printGenerated(login: string, password: string): void {
  console.log(
    `\nТимчасовий пароль для «${login}» (показується лише зараз, ніде не зберігається):\n\n    ${password}\n`,
  );
  console.log('Під час першого входу система попросить його змінити.');
}

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      login: { type: 'string' },
      role: { type: 'string', multiple: true },
      generate: { type: 'boolean', default: false },
      'password-stdin': { type: 'boolean', default: false },
      'must-change': { type: 'boolean', default: false },
      update: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });
  if (!command || values.help) {
    console.log(USAGE);
    return;
  }

  loadEnvFiles();
  const url = databaseUrl();
  if (!url) throw new CliError('Не задано DATABASE_URL (або POSTGRES_PASSWORD у кореневому .env)');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  const prefix = process.env.QUEUE_PREFIX ?? 'mediscan';
  const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';
  const audit = (
    action: AuditAction,
    user: { id: string; login: string },
    details: Record<string, unknown>,
  ) =>
    prisma.auditLog.create({
      data: {
        action,
        objectType: 'user',
        objectId: user.id,
        details: { login: user.login, via: 'cli', ...details },
      },
    });
  const revoke = async (userId: string): Promise<number> => {
    const redis = new Redis({ ...redisOptions(redisUrl), maxRetriesPerRequest: 2, lazyConnect: true });
    try {
      await redis.connect();
      return await revokeUserSessions(redis, prefix, userId);
    } catch (e) {
      console.warn(`Попередження: не вдалося закрити сесії в Redis (${(e as Error).message})`);
      return 0;
    } finally {
      redis.disconnect();
    }
  };

  try {
    if (command === 'list') {
      const users = await prisma.user.findMany({ orderBy: { login: 'asc' } });
      if (!users.length)
        console.log('Користувачів немає. Створіть першого: user:create --login admin --role admin');
      for (const u of users) {
        const roles = (u.roles as Role[]).map((r) => ROLE_LABEL_UK[r]).join(', ');
        const flags = [!u.isActive && 'вимкнено', u.mustChangePassword && 'має змінити пароль']
          .filter(Boolean)
          .join(', ');
        console.log(`${u.login.padEnd(24)} ${roles}${flags ? `  (${flags})` : ''}`);
      }
      return;
    }

    const login = normalizeLogin(values.login ?? '');
    if (!LOGIN_RE.test(login)) {
      throw new CliError('Вкажіть --login: 3–32 символи, латинські малі літери, цифри, «.», «-», «_»');
    }

    if (command === 'create') {
      const roles = [...new Set((values.role ?? []).flatMap((r) => r.split(',')).map((r) => r.trim()))];
      const bad = roles.filter((r) => !ROLES.includes(r as Role));
      if (!roles.length || bad.length) {
        throw new CliError(
          `Вкажіть --role: ${ROLES.join(' | ')}${bad.length ? ` (невідомо: ${bad.join(', ')})` : ''}`,
        );
      }
      const existing = await prisma.user.findUnique({ where: { login } });
      if (existing && !values.update) {
        throw new CliError(`Користувач «${login}» уже існує (--update — оновити ролі й пароль)`);
      }
      const { password, generated } = await obtainPassword(login, {
        generate: values.generate,
        stdin: values['password-stdin'],
      });
      const problem = passwordProblem(password, login);
      if (problem) throw new CliError(problem);
      if (existing) {
        // --update: для сценаріїв розгортання й тестів — ролі, пароль, увімкнено, розблоковано
        await prisma.user.update({
          where: { id: existing.id },
          data: {
            roles: roles as Role[],
            passwordHash: await hashPassword(password),
            mustChangePassword: generated || values['must-change'],
            isActive: true,
            failedLogins: 0,
            lockedUntil: null,
            passwordChangedAt: new Date(),
          },
        });
        const closed = await revoke(existing.id);
        await audit('password_reset', existing, { roles, update: true, sessionsClosed: closed });
        console.log(`Оновлено «${login}»: ${(roles as Role[]).map((r) => ROLE_LABEL_UK[r]).join(', ')}.`);
        if (generated) printGenerated(login, password);
        return;
      }
      const user = await prisma.user.create({
        data: {
          login,
          roles: roles as Role[],
          passwordHash: await hashPassword(password),
          mustChangePassword: generated || values['must-change'],
        },
      });
      await audit('user_created', user, { roles });
      console.log(`Створено «${login}»: ${(roles as Role[]).map((r) => ROLE_LABEL_UK[r]).join(', ')}.`);
      if (generated) printGenerated(login, password);
      return;
    }

    const user = await prisma.user.findUnique({ where: { login } });
    if (!user) throw new CliError(`Користувача «${login}» не знайдено`);

    if (command === 'reset-password') {
      const { password, generated } = await obtainPassword(login, {
        generate: !values['password-stdin'],
        stdin: values['password-stdin'],
      });
      const problem = passwordProblem(password, login);
      if (problem) throw new CliError(problem);
      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: await hashPassword(password),
          mustChangePassword: true,
          failedLogins: 0,
          lockedUntil: null,
          passwordChangedAt: new Date(),
        },
      });
      const closed = await revoke(user.id);
      await audit('password_reset', user, { sessionsClosed: closed });
      console.log(`Пароль «${login}» скинуто, відкритих сесій закрито: ${closed}.`);
      if (generated) printGenerated(login, password);
      else console.log('Під час наступного входу система попросить змінити пароль.');
      return;
    }

    if (command === 'disable' || command === 'enable') {
      const active = command === 'enable';
      await prisma.user.update({
        where: { id: user.id },
        data: { isActive: active, ...(active ? { failedLogins: 0, lockedUntil: null } : {}) },
      });
      const closed = active ? 0 : await revoke(user.id);
      await audit(active ? 'user_enabled' : 'user_disabled', user, { sessionsClosed: closed });
      console.log(
        active ? `«${login}» увімкнено.` : `«${login}» вимкнено, відкритих сесій закрито: ${closed}.`,
      );
      return;
    }

    throw new CliError(`Невідома команда «${command}»\n${USAGE}`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e: unknown) => {
    console.error(e instanceof CliError ? e.message : `Помилка: ${(e as Error).message}`);
    process.exit(1);
  });
}
