import { execSync } from 'node:child_process';
import { resolve } from 'node:path';

import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../src/generated/prisma/client';
import { testEnv } from './env';

/**
 * Щоразу створює БД mediscan_test заново і застосовує міграції: журнал дій (audit_log) не можна очистити навіть у
 * тестах — тригер забороняє DELETE / TRUNCATE.
 */
export default async function globalSetup(): Promise<void> {
  const { adminUrl, testUrl } = testEnv();
  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: adminUrl }) });
  try {
    await admin.$executeRawUnsafe('DROP DATABASE IF EXISTS mediscan_test WITH (FORCE)');
    await admin.$executeRawUnsafe('CREATE DATABASE mediscan_test');
  } finally {
    await admin.$disconnect();
  }
  execSync('pnpm exec prisma migrate deploy', {
    cwd: resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: 'pipe',
  });
}
