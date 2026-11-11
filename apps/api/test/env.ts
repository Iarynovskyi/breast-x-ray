import { resolve } from 'node:path';

import { databaseUrl, loadEnvFiles } from '../src/config/env-files';

/** Тестова БД: та сама адреса Postgres, що й для розробки, але база mediscan_test. */
export function testEnv(): { adminUrl: string; testUrl: string } {
  loadEnvFiles(resolve(__dirname, '..'));
  const base = process.env.E2E_DATABASE_URL ?? databaseUrl();
  if (!base) {
    throw new Error(
      'e2e: потрібен Postgres (docker compose up -d postgres) і POSTGRES_PASSWORD у кореневому .env',
    );
  }
  const admin = new URL(base);
  const test = new URL(base);
  test.pathname = '/mediscan_test';
  return { adminUrl: admin.toString(), testUrl: test.toString() };
}
