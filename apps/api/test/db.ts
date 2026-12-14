import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../src/generated/prisma/client';
import { testEnv } from './env';

export function dbAs(who: 'superuser' | 'owner' | 'app'): PrismaClient {
  const env = testEnv();
  const url = who === 'superuser' ? env.testUrl : who === 'owner' ? env.ownerUrl : env.appUrl;
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

export async function resetTables(sql: string): Promise<void> {
  const db = dbAs('superuser');
  try {
    await db.$executeRawUnsafe(sql);
  } finally {
    await db.$disconnect();
  }
}
