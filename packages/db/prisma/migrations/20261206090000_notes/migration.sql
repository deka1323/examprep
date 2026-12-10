-- CreateTable
CREATE TABLE "notes" (
    "id" UUID NOT NULL,
    "exam_paper_id" UUID NOT NULL,
    "subject_id" UUID,
    "title_en" TEXT NOT NULL,
    "title_as" TEXT,
    "language" "Language" NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "note_files" (
    "note_id" UUID NOT NULL,
    "bytes" BYTEA NOT NULL,

    CONSTRAINT "note_files_pkey" PRIMARY KEY ("note_id")
);

-- CreateIndex
CREATE INDEX "notes_exam_paper_id_is_published_idx" ON "notes"("exam_paper_id", "is_published");

-- AddForeignKey
ALTER TABLE "notes" ADD CONSTRAINT "notes_exam_paper_id_fkey" FOREIGN KEY ("exam_paper_id") REFERENCES "exam_papers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notes" ADD CONSTRAINT "notes_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note_files" ADD CONSTRAINT "note_files_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

