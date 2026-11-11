-- Послідовність для внутрішніх номерів пацієнтів (Patient.code = П-0001…); Prisma її не генерує.
CREATE SEQUENCE IF NOT EXISTS "patient_code_seq";

-- CreateEnum
CREATE TYPE "StudyStatus" AS ENUM ('received', 'analyzing', 'done', 'unreliable', 'failed');

-- CreateEnum
CREATE TYPE "StudySource" AS ENUM ('dicom', 'manual');

-- CreateEnum
CREATE TYPE "Risk" AS ENUM ('high', 'mid', 'low');

-- CreateTable
CREATE TABLE "patients" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL DEFAULT 'П-' || lpad(nextval('patient_code_seq')::text, 4, '0'),
    "id_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "studies" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "patient_id" UUID NOT NULL,
    "orthanc_id" TEXT NOT NULL,
    "study_instance_uid" TEXT NOT NULL,
    "study_date" TIMESTAMP(3),
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" "StudySource" NOT NULL DEFAULT 'dicom',
    "status" "StudyStatus" NOT NULL DEFAULT 'received',
    "risk" "Risk",
    "sort_rank" INTEGER NOT NULL DEFAULT 0,
    "previous_study_id" UUID,
    "error" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "studies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analyses" (
    "id" UUID NOT NULL,
    "study_id" UUID NOT NULL,
    "instance_orthanc_id" TEXT NOT NULL,
    "model_version" TEXT NOT NULL,
    "threshold_method" TEXT NOT NULL,
    "predictions" JSONB NOT NULL,
    "triage_score" DOUBLE PRECISION,
    "triage_threshold" DOUBLE PRECISION,
    "triage_decision" TEXT,
    "triage_target" DOUBLE PRECISION,
    "input_warnings" JSONB NOT NULL,
    "unreliable" BOOLEAN NOT NULL,
    "ood_score" DOUBLE PRECISION,
    "report_text" TEXT NOT NULL,
    "removed_sentences" JSONB NOT NULL,
    "image_width" INTEGER NOT NULL,
    "image_height" INTEGER NOT NULL,
    "dicom_info" JSONB NOT NULL,
    "processing_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analyses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orthanc_cursor" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "last_seq" INTEGER NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "orthanc_cursor_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "patients_code_key" ON "patients"("code");

-- CreateIndex
CREATE UNIQUE INDEX "patients_id_hash_key" ON "patients"("id_hash");

-- CreateIndex
CREATE UNIQUE INDEX "studies_number_key" ON "studies"("number");

-- CreateIndex
CREATE UNIQUE INDEX "studies_orthanc_id_key" ON "studies"("orthanc_id");

-- CreateIndex
CREATE UNIQUE INDEX "studies_study_instance_uid_key" ON "studies"("study_instance_uid");

-- CreateIndex
CREATE INDEX "studies_status_sort_rank_received_at_idx" ON "studies"("status", "sort_rank", "received_at");

-- CreateIndex
CREATE INDEX "studies_patient_id_study_date_idx" ON "studies"("patient_id", "study_date");

-- CreateIndex
CREATE UNIQUE INDEX "analyses_study_id_key" ON "analyses"("study_id");

-- AddForeignKey
ALTER TABLE "studies" ADD CONSTRAINT "studies_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studies" ADD CONSTRAINT "studies_previous_study_id_fkey" FOREIGN KEY ("previous_study_id") REFERENCES "studies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_study_id_fkey" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
