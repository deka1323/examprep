-- CreateEnum
CREATE TYPE "ReferenceSourceKind" AS ENUM ('OFFICIAL_PAPER', 'COACHING', 'PRACTICE_SITE', 'TEXTBOOK', 'TEACHER', 'OTHER');

-- CreateEnum
CREATE TYPE "ReferenceRights" AS ENUM ('OFFICIAL', 'OWNED', 'LICENSED', 'STYLE_ONLY');

-- CreateEnum
CREATE TYPE "ReferenceImportStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "reference_collections" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ReferenceSourceKind" NOT NULL,
    "rights" "ReferenceRights" NOT NULL,
    "exam_paper_id" UUID,
    "year" SMALLINT,
    "url" TEXT,
    "text" TEXT,
    "answer_key_url" TEXT,
    "notes" TEXT,
    "status" "ReferenceImportStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "questions_found" INTEGER,
    "questions_added" INTEGER,
    "source_document_id" UUID,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "reference_collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reference_questions" (
    "id" UUID NOT NULL,
    "collection_id" UUID NOT NULL,
    "exam_paper_id" UUID,
    "year" SMALLINT,
    "topic_id" UUID,
    "format" "QuestionFormat" NOT NULL,
    "difficulty" "Difficulty",
    "number" INTEGER,
    "stem_en" TEXT,
    "options_en" JSONB,
    "stem_as" TEXT,
    "options_as" JSONB,
    "correct_option" SMALLINT,
    "pattern" TEXT,
    "content_hash" TEXT NOT NULL,
    "is_excluded" BOOLEAN NOT NULL DEFAULT false,
    "embedding" vector(1024),
    "embedding_model" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reference_questions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reference_collections_status_created_at_idx" ON "reference_collections"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "reference_questions_content_hash_key" ON "reference_questions"("content_hash");

-- CreateIndex
CREATE INDEX "reference_questions_exam_paper_id_topic_id_format_idx" ON "reference_questions"("exam_paper_id", "topic_id", "format");

-- CreateIndex
CREATE INDEX "reference_questions_collection_id_idx" ON "reference_questions"("collection_id");

-- CreateIndex
CREATE INDEX "reference_questions_topic_id_idx" ON "reference_questions"("topic_id");

-- AddForeignKey
ALTER TABLE "reference_collections" ADD CONSTRAINT "reference_collections_exam_paper_id_fkey" FOREIGN KEY ("exam_paper_id") REFERENCES "exam_papers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reference_collections" ADD CONSTRAINT "reference_collections_source_document_id_fkey" FOREIGN KEY ("source_document_id") REFERENCES "source_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reference_questions" ADD CONSTRAINT "reference_questions_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "reference_collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reference_questions" ADD CONSTRAINT "reference_questions_exam_paper_id_fkey" FOREIGN KEY ("exam_paper_id") REFERENCES "exam_papers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reference_questions" ADD CONSTRAINT "reference_questions_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "topics"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---- Hand-written ----------------------------------------------------------------------------

-- A collection is either a URL to fetch or pasted text, never both or neither.
ALTER TABLE "reference_collections" ADD CONSTRAINT "reference_collections_url_or_text_check"
  CHECK (("url" IS NULL) <> ("text" IS NULL));

-- Every reference question carries at least one language.
ALTER TABLE "reference_questions" ADD CONSTRAINT "reference_questions_has_stem_check"
  CHECK ("stem_en" IS NOT NULL OR "stem_as" IS NOT NULL);

-- No vector index: retrieval always narrows by paper, topic and format first (the btree index
-- above), then ranks that small set by cosine distance.
