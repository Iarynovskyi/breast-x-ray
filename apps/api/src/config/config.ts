import { Global, Module } from '@nestjs/common';
import { z } from 'zod';

import { databaseUrl, loadEnvFiles } from './env-files';

export const APP_CONFIG = Symbol('APP_CONFIG');

const flag = (def: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .default(def);
const bool = flag(true);

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1, 'задайте DATABASE_URL (або POSTGRES_PASSWORD у кореневому .env)'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  QUEUE_PREFIX: z.string().default('mediscan'),
  ORTHANC_URL: z.url().default('http://localhost:8042'),
  ORTHANC_USER: z.string().default('mediscan'),
  ORTHANC_PASSWORD: z.string().min(1, 'задайте ORTHANC_PASSWORD'),
  ORTHANC_POLL_MS: z.coerce.number().int().min(200).default(2000),
  ORTHANC_POLL_ENABLED: bool,
  INFERENCE_URL: z.url().default('http://localhost:8001'),
  INFERENCE_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  PATIENT_ID_SECRET: z.string().min(16, 'PATIENT_ID_SECRET має бути не коротшим за 16 символів'),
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
  IMAGE_CACHE_MB: z.coerce.number().int().min(0).default(256),

  PUBLIC_URL: z.url().default('http://localhost:8080'),
  SESSION_IDLE_MIN: z.coerce.number().positive().default(30),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().positive().default(12),
  SESSION_WARN_SEC: z.coerce.number().int().positive().default(120),
  SESSION_SWEEP_MS: z.coerce.number().int().min(1000).default(30_000),
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
  LOGIN_LOCK_MIN: z.coerce.number().positive().default(15),
  LOGIN_IP_MAX_FAILS: z.coerce.number().int().min(1).default(30),
  LOGIN_IP_WINDOW_MIN: z.coerce.number().positive().default(15),
  LOGIN_IP_BLOCK_MIN: z.coerce.number().positive().default(15),
  TRUST_PROXY: z.string().default('loopback'),
  TRUST_PROXY_HOSTS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  FACILITY_NAME: z.string().min(1).default('Medical facility'),
  PDF_PATIENT_DETAILS: flag(false),

  MAX_UPLOAD_MB: z.coerce.number().positive().max(200).default(20),
  RESULTS_TO_PACS: z.enum(['off', 'ai', 'confirmed']).default('confirmed'),
  RESULTS_LANG: z.enum(['en', 'uk']).default('en'),
  PACS_DESTINATION: z
    .string()
    .default('')
    .refine(
      (v) => v === '' || /^[A-Za-z0-9 ._-]{1,16}@[A-Za-z0-9.-]+:\d{1,5}$/.test(v),
      'очікується AE@host:port, напр. PACS@192.168.1.10:104',
    ),

  CRITICAL_CLASSES: z
    .string()
    .default('Pneumothorax,Pleural Effusion,Edema')
    .transform((v) =>
      v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  HIGH_RISK_PROBABILITY: z.coerce.number().gt(0).lte(1).default(0.7),

  DEMO_SHOW_TRUTH: flag(false),
  DEMO_TRUTH_FILE: z.string().default('/demo-truth/nih_truth.jsonl'),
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
