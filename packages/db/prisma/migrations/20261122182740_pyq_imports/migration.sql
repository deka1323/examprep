-- CreateEnum
CREATE TYPE "PyqImportStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "pyq_imports" (
    "id" UUID NOT NULL,
    "exam_paper_id" UUID NOT NULL,
    "year" SMALLINT NOT NULL,
    "paper_url" TEXT NOT NULL,
    "answer_key_url" TEXT,
    "status" "PyqImportStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "questions_found" INTEGER,
    "drafts_created" INTEGER,
    "source_document_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "pyq_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pyq_imports_status_created_at_idx" ON "pyq_imports"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pyq_imports_exam_paper_id_year_paper_url_key" ON "pyq_imports"("exam_paper_id", "year", "paper_url");

-- AddForeignKey
ALTER TABLE "pyq_imports" ADD CONSTRAINT "pyq_imports_exam_paper_id_fkey" FOREIGN KEY ("exam_paper_id") REFERENCES "exam_papers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pyq_imports" ADD CONSTRAINT "pyq_imports_source_document_id_fkey" FOREIGN KEY ("source_document_id") REFERENCES "source_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
