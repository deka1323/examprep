-- AlterTable
ALTER TABLE "question_drafts" ADD COLUMN     "embedding" vector(1024),
ADD COLUMN     "embedding_model" TEXT;
