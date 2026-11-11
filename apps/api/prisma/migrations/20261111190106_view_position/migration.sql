-- AlterTable
ALTER TABLE "analyses" ADD COLUMN     "view_position" TEXT;

-- AlterTable
ALTER TABLE "patients" ALTER COLUMN "code" SET DEFAULT 'П-' || lpad(nextval('patient_code_seq')::text, 4, '0');

-- AlterTable
ALTER TABLE "studies" ADD COLUMN     "view_position" TEXT;
