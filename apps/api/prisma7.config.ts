// Конфіг Prisma CLI (migrate / generate). Самодостатній: у Docker-образі TS-джерел src/ немає.
// Адреса БД — DATABASE_URL; локально (pnpm dev) — зібрана з POSTGRES_PASSWORD / POSTGRES_PORT кореневого .env.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

import { defineConfig } from 'prisma/config';

function fromDotEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const file of [resolve(__dirname, '.env'), resolve(__dirname, '..', '..', '.env')]) {
    if (existsSync(file)) Object.assign(out, { ...parseEnv(readFileSync(file, 'utf8')), ...out });
  }
  return out;
}

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = { ...fromDotEnv(), ...process.env };
  if (!env.POSTGRES_PASSWORD) return '';
  return `postgresql://mediscan:${encodeURIComponent(env.POSTGRES_PASSWORD)}@localhost:${env.POSTGRES_PORT ?? '5432'}/mediscan`;
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: databaseUrl() },
});
