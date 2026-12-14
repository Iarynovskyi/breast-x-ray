import { resolve } from 'node:path';

import { databaseUrl, loadEnvFiles } from '../src/config/env-files';
import { APP_ROLE, OWNER_ROLE, urlAs } from '../src/db/roles';

export function testEnv(): {
  adminUrl: string;
  testUrl: string;
  ownerUrl: string;
  appUrl: string;
  passwords: { owner: string; app: string };
} {
  loadEnvFiles(resolve(__dirname, '..'));
  const base = process.env.E2E_DATABASE_URL ?? databaseUrl({ ...process.env, DATABASE_URL: undefined });
  if (!base) {
    throw new Error(
      'e2e: потрібен Postgres (docker compose up -d postgres) і POSTGRES_PASSWORD у кореневому .env',
    );
  }
  const passwords = {
    owner: process.env.POSTGRES_OWNER_PASSWORD ?? '',
    app: process.env.POSTGRES_APP_PASSWORD ?? '',
  };
  if (!passwords.owner || !passwords.app) {
    throw new Error('e2e: задайте POSTGRES_OWNER_PASSWORD і POSTGRES_APP_PASSWORD у кореневому .env');
  }
  const admin = new URL(base);
  const test = new URL(base);
  test.pathname = '/mediscan_test';
  return {
    adminUrl: admin.toString(),
    testUrl: test.toString(),
    ownerUrl: urlAs(test.toString(), OWNER_ROLE, passwords.owner),
    appUrl: urlAs(test.toString(), APP_ROLE, passwords.app),
    passwords,
  };
}
