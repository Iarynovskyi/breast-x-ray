import { PrismaPg } from '@prisma/adapter-pg';

import { setupDatabase } from '../src/db/roles';
import { PrismaClient } from '../src/generated/prisma/client';
import { testEnv } from './env';

export default async function globalSetup(): Promise<void> {
  const { adminUrl, testUrl, passwords } = testEnv();
  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: adminUrl }) });
  try {
    await admin.$executeRawUnsafe('DROP DATABASE IF EXISTS mediscan_test WITH (FORCE)');
    await admin.$executeRawUnsafe('CREATE DATABASE mediscan_test');
  } finally {
    await admin.$disconnect();
  }
  await setupDatabase(testUrl, passwords);
}
