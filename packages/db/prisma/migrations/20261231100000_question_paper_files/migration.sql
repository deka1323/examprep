-- CreateTable
CREATE TABLE "source_document_files" (
    "document_id" UUID NOT NULL,
    "bytes" BYTEA NOT NULL,

    CONSTRAINT "source_document_files_pkey" PRIMARY KEY ("document_id")
);

-- AddForeignKey
ALTER TABLE "source_document_files" ADD CONSTRAINT "source_document_files_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "source_documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
