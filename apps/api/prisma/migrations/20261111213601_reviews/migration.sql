-- CreateEnum
CREATE TYPE "Verdict" AS ENUM ('agree', 'disagree');

-- AlterEnum
ALTER TYPE "StudyStatus" ADD VALUE 'reviewed';

-- AlterTable
ALTER TABLE "studies" ADD COLUMN     "reviewed_at" TIMESTAMP(3),
ADD COLUMN     "unreliable" BOOLEAN NOT NULL DEFAULT false;

-- Черга «Ненадійні знімки» тепер за полем unreliable (після підтвердження status стає reviewed)
UPDATE "studies" SET "unreliable" = true WHERE "status" = 'unreliable';

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "study_id" UUID NOT NULL,
    "conclusion" TEXT,
    "confirmed_by_id" UUID,
    "confirmed_at" TIMESTAMP(3),
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3),
    "locked_by_id" UUID,
    "locked_until" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_verdicts" (
    "review_id" UUID NOT NULL,
    "class_id" INTEGER NOT NULL,
    "class_name" TEXT NOT NULL,
    "verdict" "Verdict" NOT NULL,
    "comment" TEXT,

    CONSTRAINT "review_verdicts_pkey" PRIMARY KEY ("review_id","class_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reviews_study_id_key" ON "reviews"("study_id");

-- CreateIndex
CREATE INDEX "reviews_confirmed_at_idx" ON "reviews"("confirmed_at");

-- CreateIndex
CREATE INDEX "studies_unreliable_sort_rank_received_at_idx" ON "studies"("unreliable", "sort_rank", "received_at");

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_study_id_fkey" FOREIGN KEY ("study_id") REFERENCES "studies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_locked_by_id_fkey" FOREIGN KEY ("locked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_verdicts" ADD CONSTRAINT "review_verdicts_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;
