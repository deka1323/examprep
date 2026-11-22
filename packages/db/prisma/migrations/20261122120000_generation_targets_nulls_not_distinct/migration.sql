-- A target with no exam paper (exam_paper_id NULL, "applies to every paper") must also be
-- unique per topic and difficulty. Postgres treats NULLs as distinct in unique indexes unless
-- told otherwise; Prisma cannot express NULLS NOT DISTINCT, so the index is recreated here with
-- the same name (Prisma's drift check stays clean).
DROP INDEX "generation_targets_topic_id_exam_paper_id_difficulty_key";
CREATE UNIQUE INDEX "generation_targets_topic_id_exam_paper_id_difficulty_key"
  ON "generation_targets" ("topic_id", "exam_paper_id", "difficulty") NULLS NOT DISTINCT;
