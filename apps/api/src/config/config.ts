import { Global, Module } from '@nestjs/common';
import { z } from 'zod';

import { databaseUrl, loadEnvFiles } from './env-files';

export const APP_CONFIG = Symbol('APP_CONFIG');

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .default(true);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'задайте DATABASE_URL (або POSTGRES_PASSWORD у кореневому .env)'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  QUEUE_PREFIX: z.string().default('mediscan'),
  ORTHANC_URL: z.url().default('http://localhost:8042'),
  ORTHANC_USER: z.string().default('mediscan'),
  ORTHANC_PASSWORD: z.string().min(1, 'задайте ORTHANC_PASSWORD'),
  /** Опитування Orthanc /changes (мс). ORTHANC_POLL_ENABLED=false — вимкнути (тести викликають pollOnce самі). */
  ORTHANC_POLL_MS: z.coerce.number().int().min(200).default(2000),
  ORTHANC_POLL_ENABLED: bool,
  INFERENCE_URL: z.url().default('http://localhost:8001'),
  INFERENCE_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  PATIENT_ID_SECRET: z.string().min(16, 'PATIENT_ID_SECRET має бути не коротшим за 16 символів'),
  /** Пояс лікарні (IANA): у ньому апарат записує StudyDate / StudyTime (DICOM зберігає час без поясу). */
  HOSPITAL_TZ: z
    .string()
    .default('Europe/Kyiv')
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'невідомий часовий пояс (очікується IANA, напр. Europe/Kyiv)'),
  OHIF_PUBLIC_URL: z.url().default('http://localhost:8043/ohif/viewer'),
  ANALYSIS_ATTEMPTS: z.coerce.number().int().min(1).default(3),
  ANALYSIS_BACKOFF_MS: z.coerce.number().int().min(0).default(5000),
  /** Кеш PNG знімків і масок у пам'яті (МБ). На диск не пишеться: знімки живуть лише в Orthanc. */
  IMAGE_CACHE_MB: z.coerce.number().int().min(0).default(256),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse({ ...env, DATABASE_URL: databaseUrl(env) });
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Некоректні змінні середовища:\n${lines.join('\n')}`);
  }
  return parsed.data;
}

@Global()
@Module({
  providers: [
    {
      provide: APP_CONFIG,
      useFactory: (): AppConfig => {
        loadEnvFiles();
        return loadConfig();
      },
    },
  ],
  exports: [APP_CONFIG],
})
export class ConfigModule {}
