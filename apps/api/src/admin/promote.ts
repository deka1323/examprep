import { createHash } from "node:crypto";

import { renderTexts, type RenderedMathMap } from "../math.ts";
import type { Database, Prisma } from "@examprep/db";
import { questionDraftPayloadSchema, type QuestionDraftPayload } from "@examprep/shared";

import { audit } from "./audit.ts";

/** Normalises text for duplicate detection: case, whitespace and Unicode form. */
function normalise(value: string): string {
  return value.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Hash of the English stem + options (order-insensitive): blocks exact duplicates. */
export function contentHash(payload: QuestionDraftPayload): string {
  const en = payload.translations.en;
  const options = en.options.map(normalise).sort();
  return createHash("sha256")
    .update([normalise(en.stem), ...options].join("\u0001"))
    .digest("hex");
}

/** Question translations to store, from a contract payload (Assamese marked machine-written). */
/** Maths in each language's text, rendered to SVG (before the transaction: it takes time). */
export async function payloadMath(payload: QuestionDraftPayload) {
  const out: Partial<Record<"as" | "en", RenderedMathMap | null>> = {};
  for (const [lang, t] of Object.entries(payload.translations) as Array<
    ["as" | "en", (typeof payload.translations)["en"] | undefined]
  >) {
    if (!t) continue;
    out[lang] = await renderTexts([
      t.stem,
      ...t.options,
      t.explanation,
      ...(t.optionRationales ?? []),
    ]);
  }
  return out;
}

export function translationRows(
  payload: QuestionDraftPayload,
  reviewedAt: Date,
  math: Awaited<ReturnType<typeof payloadMath>> = {},
) {
  return Object.entries(payload.translations).flatMap(([lang, t]) =>
    t
      ? [
          {
            language: lang === "as" ? ("AS" as const) : ("EN" as const),
            stem: t.stem,
            options: t.options,
            explanation: t.explanation ?? null,
            optionRationales: t.optionRationales ?? undefined,
            isMachineTranslated: lang === "as",
            reviewedAt,
            renderedMath: (math[lang as "as" | "en"] ?? undefined) as object | undefined,
          },
        ]
      : [],
  );
}

/** Resolves topic paths to ids; lists any path that does not exist. */
export async function topicIds(db: Database, paths: string[]) {
  const topics = await db.topic.findMany({
    where: { path: { in: paths } },
    select: { id: true, path: true },
  });
  const byPath = new Map(topics.map((topic) => [topic.path, topic.id]));
  return { byPath, missing: paths.filter((path) => !byPath.has(path)) };
}

export class PromoteError extends Error {
  constructor(
    readonly code:
      "NOT_FOUND" | "NOT_REVIEWABLE" | "INVALID_PAYLOAD" | "UNKNOWN_TOPIC" | "DUPLICATE",
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/** Draft statuses a reviewer may still approve or reject. */
export const REVIEWABLE_STATUSES = ["NEEDS_REVIEW", "REJECTED_AUTO", "PENDING_CHECKS"] as const;
const REVIEWABLE = new Set<string>(REVIEWABLE_STATUSES);
export const isReviewable = (status: string) => REVIEWABLE.has(status);

/** The English stem and options: what a question's embedding is computed from. */
function englishText(payload: unknown): string | null {
  const en = (payload as { translations?: { en?: { stem?: unknown; options?: unknown } } })
    ?.translations?.en;
  if (typeof en?.stem !== "string" || !Array.isArray(en.options)) return null;
  return JSON.stringify([en.stem.trim(), en.options.map((o) => String(o).trim())]);
}

type Tx = Prisma.TransactionClient;
type DraftRow = { id: string; status: string; payload: unknown; confidence: number | null };

/** A draft checked against the contract and ready to publish (maths already rendered). */
export interface PreparedDraft {
  draft: DraftRow;
  payload: QuestionDraftPayload;
  edited: boolean;
  hash: string;
  topicByPath: Map<string, string>;
  publishedAt: Date;
  translations: ReturnType<typeof translationRows>;
}

/**
 * The checks that need no transaction: contract, topics, and the maths rendering (slow). Throws
 * a PromoteError when the draft cannot be published. `topics` lets a caller resolve the topic
 * paths of many drafts in one query.
 */
export async function prepareDraft(
  db: Database,
  draft: DraftRow,
  editedPayload?: unknown,
  topics?: Map<string, string>,
): Promise<PreparedDraft> {
  if (!isReviewable(draft.status)) {
    throw new PromoteError("NOT_REVIEWABLE", `draft is ${draft.status}`);
  }
  const parsed = questionDraftPayloadSchema.safeParse(editedPayload ?? draft.payload);
  if (!parsed.success) {
    throw new PromoteError(
      "INVALID_PAYLOAD",
      "payload does not match the contract",
      parsed.error.issues,
    );
  }
  const payload = parsed.data;

  let topicByPath = topics;
  let missing = payload.topicPaths.filter((path) => !topics?.has(path));
  if (!topicByPath) ({ byPath: topicByPath, missing } = await topicIds(db, payload.topicPaths));
  if (missing.length > 0) throw new PromoteError("UNKNOWN_TOPIC", "unknown topic paths", missing);

  const publishedAt = new Date();
  return {
    draft,
    payload,
    edited: editedPayload !== undefined,
    hash: contentHash(payload),
    topicByPath,
    publishedAt,
    translations: translationRows(payload, publishedAt, await payloadMath(payload)),
  };
}

/**
 * Publishes a prepared draft inside the caller's transaction: creates the published question
 * (both languages, topics, empty stats), marks the draft approved, copies its embedding, and
 * writes the audit entry and the `question.published` outbox event.
 */
export async function publishPrepared(
  tx: Tx,
  prepared: PreparedDraft,
  reviewerId: string,
  auditExtra: Record<string, unknown> = {},
): Promise<{ questionId: string; number: number }> {
  const { draft, payload, hash, topicByPath, publishedAt: now, translations } = prepared;
  const question = await tx.question.create({
    data: {
      format: payload.format,
      status: "PUBLISHED",
      origin: payload.origin,
      pyqExamPaperId: payload.pyq?.examPaperId ?? null,
      pyqYear: payload.pyq?.year ?? null,
      difficulty: payload.difficulty,
      optionCount: payload.translations.en.options.length,
      correctOption: payload.correctOption,
      hasExplanation: Boolean(payload.translations.en.explanation),
      isCurrentAffairs: payload.isCurrentAffairs,
      validUntil: payload.validUntil ? new Date(payload.validUntil) : null,
      sourceUrl: payload.sourceUrl ?? null,
      contentHash: hash,
      qualityScore: draft.confidence,
      publishedAt: now,
      translations: { create: translations },
      topics: {
        create: payload.topicPaths.map((path, index) => ({
          topicId: topicByPath.get(path)!,
          isPrimary: index === 0,
        })),
      },
      stats: { create: {} },
    },
    select: { id: true, number: true },
  });
  await tx.questionDraft.update({
    where: { id: draft.id },
    data: {
      status: "APPROVED",
      payload: payload as object,
      reviewedById: reviewerId,
      reviewedAt: now,
      questionId: question.id,
    },
  });
  // The draft's embedding describes the new question as long as its English text is
  // unchanged; otherwise the engine's embed-questions job embeds the edited text.
  const original = englishText(draft.payload);
  if (original !== null && original === englishText(payload)) {
    await tx.$executeRaw`
      INSERT INTO question_embeddings (question_id, model, embedding, updated_at)
      SELECT ${question.id}::uuid, embedding_model, embedding, now()
        FROM question_drafts
       WHERE id = ${draft.id}::uuid AND embedding IS NOT NULL AND embedding_model IS NOT NULL`;
  }
  await tx.outboxEvent.create({
    data: {
      type: "question.published",
      aggregateId: question.id,
      payload: { questionId: question.id },
    },
  });
  await audit(tx, {
    actorId: reviewerId,
    action: prepared.edited ? "draft.approve_edited" : "draft.approve",
    entity: "question_drafts",
    entityId: draft.id,
    after: { questionId: question.id, ...auditExtra },
  });
  return { questionId: question.id, number: question.number };
}

/**
 * Approves a draft: validates it against the contract, then publishes it (see publishPrepared)
 * in one transaction.
 */
export async function promoteDraft(
  db: Database,
  input: { draftId: string; reviewerId: string; editedPayload?: unknown },
): Promise<{ questionId: string; number: number }> {
  const draft = await db.questionDraft.findUnique({
    where: { id: input.draftId },
    select: { id: true, status: true, payload: true, confidence: true },
  });
  if (!draft) throw new PromoteError("NOT_FOUND", "draft not found");
  const prepared = await prepareDraft(db, draft, input.editedPayload);

  const duplicate = await db.question.findUnique({
    where: { contentHash: prepared.hash },
    select: { number: true },
  });
  if (duplicate)
    throw new PromoteError("DUPLICATE", `same question already exists (Q#${duplicate.number})`);

  return db.$transaction((tx) => publishPrepared(tx, prepared, input.reviewerId));
}
