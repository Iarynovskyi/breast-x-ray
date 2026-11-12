/**
 * Налаштування БД (одноразовий сервіс migrate у docker compose, до старту api):
 *   node dist/cli/db.js setup
 * Змінні: DATABASE_ADMIN_URL (суперкористувач образу postgres), DB_OWNER_PASSWORD, DB_APP_PASSWORD.
 * Кроки: ролі mediscan_owner / mediscan_app -> prisma migrate deploy від власника -> права mediscan_app.
 */
import { APP_ROLE, OWNER_ROLE, setupDatabase } from '../db/roles';

async function main(): Promise<void> {
  const [cmd] = process.argv.slice(2);
  if (cmd !== 'setup') {
    console.error('Використання: node dist/cli/db.js setup');
    process.exit(2);
  }
  const adminUrl = process.env.DATABASE_ADMIN_URL;
  if (!adminUrl) throw new Error('Задайте DATABASE_ADMIN_URL (суперкористувач PostgreSQL)');
  await setupDatabase(
    adminUrl,
    { owner: process.env.DB_OWNER_PASSWORD ?? '', app: process.env.DB_APP_PASSWORD ?? '' },
    (s) => console.log(s),
  );
  console.log(`Готово: міграції від ${OWNER_ROLE}, api працює під ${APP_ROLE}`);
}

main().catch((e: Error) => {
  console.error(`Помилка налаштування БД: ${e.message}`);
  process.exit(1);
});
