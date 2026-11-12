-- Фаза 4: налаштування з адміністрування (пороги, ціль сортування) і нові дії журналу.

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'settings_changed';
ALTER TYPE "AuditAction" ADD VALUE 'user_roles_changed';
ALTER TYPE "AuditAction" ADD VALUE 'stats_exported';
ALTER TYPE "AuditAction" ADD VALUE 'audit_exported';

-- CreateTable
CREATE TABLE "app_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "updated_by_id" UUID,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key")
);

