import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../src/generated/prisma/client';
import { testEnv } from './env';

/**
 * Окремі підключення до mediscan_test для тестів: api працює під mediscan_app (без TRUNCATE і без змін журналу),
 * тож підготовка даних іде від суперкористувача, а перевірки прав — від конкретних ролей.
 */
export function dbAs(who: 'superuser' | 'owner' | 'app'): PrismaClient {
  const env = testEnv();
  const url = who === 'superuser' ? env.testUrl : who === 'owner' ? env.ownerUrl : env.appUrl;
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

/** TRUNCATE від суперкористувача (у mediscan_app такого права немає). */
export async function resetTables(sql: string): Promise<void> {
  const db = dbAs('superuser');
  try {
    await db.$executeRawUnsafe(sql);
  } finally {
    await db.$disconnect();
  }
}
