-- Поріг показу рівнів, з яким оцінено аналіз (null — аналіз до появи налаштування: як для сортування)
ALTER TABLE "analyses" ADD COLUMN "display_method" TEXT;

-- Мова інтерфейсу користувача (en — за замовчуванням)
ALTER TABLE "users" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'en';
ALTER TABLE "users" ADD CONSTRAINT "users_locale_check" CHECK ("locale" IN ('en', 'uk'));

-- Мова шаблонного висновку: мова лікаря на момент першого відкриття картки
ALTER TABLE "reviews" ADD COLUMN "template_lang" TEXT;

-- Журнал: зміна мови інтерфейсу
ALTER TYPE "AuditAction" ADD VALUE 'locale_changed';
