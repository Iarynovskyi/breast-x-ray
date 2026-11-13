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

  // ---------------------------------------------------------------- фаза 2: вхід, сесії, PDF
  /** Адреса веб-застосунку, яку бачить браузер (https://сервер:порт). Для посилань і перевірки Origin. */
  PUBLIC_URL: z.url().default('http://localhost:8080'),
  /** Тайм-аут неактивності сесії, хв (дробові значення — для тестів). */
  SESSION_IDLE_MIN: z.coerce.number().positive().default(30),
  /** Абсолютна тривалість сесії, год. */
  SESSION_ABSOLUTE_HOURS: z.coerce.number().positive().default(12),
  /** За скільки секунд до завершення сесії UI показує попередження. */
  SESSION_WARN_SEC: z.coerce.number().int().positive().default(120),
  /** Як часто шукати й закривати прострочені сесії (мс) — для запису session_expired у журнал. */
  SESSION_SWEEP_MS: z.coerce.number().int().min(1000).default(30_000),
  /** Cookie Secure: auto — за протоколом запиту (X-Forwarded-Proto від nginx), true / false — примусово. */
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
  /** Невдалих спроб входу поспіль до блокування логіна і тривалість блокування, хв. */
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
  LOGIN_LOCK_MIN: z.coerce.number().positive().default(15),
  /** М'яке обмеження за IP: понад LOGIN_IP_MAX_FAILS невдалих входів за LOGIN_IP_WINDOW_MIN хв -> 429 на LOGIN_IP_BLOCK_MIN хв. */
  LOGIN_IP_MAX_FAILS: z.coerce.number().int().min(1).default(30),
  LOGIN_IP_WINDOW_MIN: z.coerce.number().positive().default(15),
  LOGIN_IP_BLOCK_MIN: z.coerce.number().positive().default(15),
  /**
   * Від кого приймати X-Forwarded-For / -Proto: «loopback», IP або CIDR через кому. Контейнери nginx мережі compose —
   * TRUST_PROXY_HOSTS (їхні IP з DNS docker). Приватні мережі цілком НЕ довіряються: клієнт підставив би чужу IP.
   */
  TRUST_PROXY: z.string().default('loopback'),
  /** Імена проксі в мережі compose (web, viewer), чиї X-Forwarded-For приймаються; порожньо — лише TRUST_PROXY. */
  TRUST_PROXY_HOSTS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  /** Назва закладу / відділення в шапці PDF. */
  FACILITY_NAME: z.string().min(1).default('Медичний заклад'),
  /** true — у PDF ім'я та PatientID пацієнта (читаються з Orthanc у момент генерації, ніде не зберігаються). */
  PDF_PATIENT_DETAILS: flag(false),

  // ---------------------------------------------------------------- фаза 3: завантаження, результати в PACS
  /** Максимальний розмір одного завантаженого файлу, МБ. */
  MAX_UPLOAD_MB: z.coerce.number().positive().max(200).default(20),
  /** Результати в Orthanc / PACS: off — ні; ai — після аналізу моделі; confirmed — після підтвердження лікарем. */
  RESULTS_TO_PACS: z.enum(['off', 'ai', 'confirmed']).default('confirmed'),
  /** Зовнішній PACS для пересилання серій MediScan AI (C-STORE з Orthanc): AE@host:port; порожньо — не пересилати. */
  PACS_DESTINATION: z
    .string()
    .default('')
    .refine(
      (v) => v === '' || /^[A-Za-z0-9 ._-]{1,16}@[A-Za-z0-9.-]+:\d{1,5}$/.test(v),
      'очікується AE@host:port, напр. PACS@192.168.1.10:104',
    ),

  // ---------------------------------------------------------------- правило ризику
  /** Критичні стани (name_en через кому): «можливо» / «ймовірно» — ніколи не «можна відкласти»; «ймовірно» — «першочергово». */
  CRITICAL_CLASSES: z
    .string()
    .default('Pneumothorax,Pleural Effusion,Edema')
    .transform((v) =>
      v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  /** Будь-яка патологія з каліброваною ймовірністю ≥ цього — «першочергово». */
  HIGH_RISK_PROBABILITY: z.coerce.number().gt(0).lte(1).default(0.7),

  // ---------------------------------------------------------------- демо на NIH ChestX-ray14
  /** true — у картці лікаря панель «Мітки NIH (демо)». Лише для демо-даних NIH; за замовчуванням вимкнено. */
  DEMO_SHOW_TRUTH: flag(false),
  /** Файл відповідності StudyInstanceUID -> знімок NIH і його мітки (пише симулятор; поза git). */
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
