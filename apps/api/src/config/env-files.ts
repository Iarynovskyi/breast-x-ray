import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

/**
 * Локальний режим (pnpm dev): змінні з apps/api/.env і кореневого .env (того самого, що для docker compose).
 * Уже задані змінні середовища не перезаписуються. У контейнері файлів немає — усе приходить з compose.
 */
export function loadEnvFiles(apiRoot: string = resolve(__dirname, '..', '..')): void {
  for (const file of [resolve(apiRoot, '.env'), resolve(apiRoot, '..', '..', '.env')]) {
    if (!existsSync(file)) continue;
    for (const [k, v] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
      if (process.env[k] === undefined) process.env[k] = v;
    }
  }
}

/** DATABASE_URL або (локально) зібраний з POSTGRES_PASSWORD / POSTGRES_PORT кореневого .env. */
export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (!env.POSTGRES_PASSWORD) return undefined;
  const port = env.POSTGRES_PORT ?? '5432';
  return `postgresql://mediscan:${encodeURIComponent(env.POSTGRES_PASSWORD)}@localhost:${port}/mediscan`;
}
