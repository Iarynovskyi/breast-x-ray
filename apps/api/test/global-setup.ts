import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../src/generated/prisma/client';
import { testEnv } from './env';

/** Створює БД mediscan_test (якщо немає) і застосовує міграції. */
export default async function globalSetup(): Promise<void> {
  const { adminUrl, testUrl } = testEnv();
  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: adminUrl }) });
  try {
    const rows = await admin.$queryRaw<
      { n: number }[]
    >`SELECT 1 AS n FROM pg_database WHERE datname = 'mediscan_test'`;
    if (!rows.length) await admin.$executeRawUnsafe('CREATE DATABASE mediscan_test');
  } finally {
    await admin.$disconnect();
  }
  execSync('pnpm exec prisma migrate deploy', {
    cwd: resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'pipe',
  });
}
