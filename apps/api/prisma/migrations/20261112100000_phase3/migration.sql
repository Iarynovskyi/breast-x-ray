-- Фаза 3: ручне завантаження, історія аналізів, результати в PACS, нові дії журналу.

-- CreateEnum
CREATE TYPE "UploadKind" AS ENUM ('dicom', 'jpeg', 'png');

-- CreateEnum
CREATE TYPE "UploadDevice" AS ENUM ('desktop', 'mobile');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'login_rate_limited';
ALTER TYPE "AuditAction" ADD VALUE 'study_uploaded';
ALTER TYPE "AuditAction" ADD VALUE 'study_extra_images';
ALTER TYPE "AuditAction" ADD VALUE 'study_reanalyzed';
ALTER TYPE "AuditAction" ADD VALUE 'results_exported';

-- DropIndex
DROP INDEX "analyses_study_id_key";

-- AlterTable
ALTER TABLE "analyses" ADD COLUMN     "reason" TEXT NOT NULL DEFAULT 'initial',
ADD COLUMN     "superseded_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "patients" ADD COLUMN     "opaque_id" TEXT;

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "pacs_heatmap_class" INTEGER;

-- AlterTable
ALTER TABLE "studies" ADD COLUMN     "analysis_id" UUID,
ADD COLUMN     "known_instances" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "new_images_after_review" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "new_images_after_review_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "uploads" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "UploadKind" NOT NULL,
    "device" "UploadDevice" NOT NULL DEFAULT 'desktop',
    "size_bytes" INTEGER NOT NULL,
    "patient_id" UUID NOT NULL,
    "study_instance_uid" TEXT NOT NULL,
    "sop_instance_uid" TEXT NOT NULL,
    "orthanc_instance_id" TEXT,
    "study_id" UUID,
    "view_position" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "uploads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pacs_exports" (
    "id" UUID NOT NULL,
    "study_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "analysis_id" UUID,
    "heatmap_class" INTEGER,
    "sr_series_uid" TEXT NOT NULL,
    "sr_sop_uid" TEXT NOT NULL,
    "sc_series_uid" TEXT,
    "sc_sop_uid" TEXT,
    "orthanc_ids" JSONB NOT NULL DEFAULT '[]',
    "forwarded_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pacs_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "uploads_study_instance_uid_idx" ON "uploads"("study_instance_uid");

-- CreateIndex
CREATE INDEX "uploads_user_id_created_at_idx" ON "uploads"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "uploads_study_id_idx" ON "uploads"("study_id");

-- CreateIndex
CREATE UNIQUE INDEX "pacs_exports_sr_series_uid_key" ON "pacs_exports"("sr_series_uid");

-- CreateIndex
CREATE UNIQUE INDEX "pacs_exports_sc_series_uid_key" ON "pacs_exports"("sc_series_uid");

-- CreateIndex
CREATE UNIQUE INDEX "pacs_exports_study_id_version_key" ON "pacs_exports"("study_id", "version");

-- CreateIndex
CREATE INDEX "analyses_study_id_created_at_idx" ON "analyses"("study_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "patients_opaque_id_key" ON "patients"("opaque_id");

-- CreateIndex
CREATE UNIQUE INDEX "studies_analysis_id_key" ON "studies"("analysis_id");

-- Поточний аналіз дослідження: до фази 3 аналіз був один на дослідження (analyses.study_id був унікальним)
UPDATE "studies" s SET "analysis_id" = a."id" FROM "analyses" a WHERE a."study_id" = s."id";

-- Службове речення шаблону («Висновок сформовано автоматично…») більше не частина висновку лікаря: показується
-- окремою приміткою в картці й у колонтитулі PDF. Прибираємо його з уже збережених висновків.
UPDATE "reviews"
SET "conclusion" = NULLIF(btrim(replace("conclusion",
  'Висновок сформовано автоматично за результатами класифікації (14 станів). Не є діагнозом, потребує перевірки лікарем.',
  ''), E' \n'), '')
WHERE "conclusion" LIKE '%Висновок сформовано автоматично за результатами класифікації (14 станів).%';

-- AddForeignKey
ALTER TABLE "studies" ADD CONSTRAINT "studies_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analyses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uploads" ADD CONSTRAINT "uploads_study_id_fkey" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pacs_exports" ADD CONSTRAINT "pacs_exports_study_id_fkey" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

