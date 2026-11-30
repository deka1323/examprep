import type { Database, Prisma } from "@examprep/db";

import {
  isReviewable,
  prepareDraft,
  PromoteError,
  publishPrepared,
  REVIEWABLE_STATUSES,
  topicIds,
  type PreparedDraft,
} from "./promote.ts";

/** Most drafts one transaction (and one `ids` request) handles. */
export const BULK_BATCH_SIZE = 500;
/** Shown on drafts rejected in bulk without a reason. */
export const DEFAULT_BULK_REJECT_REASON = "Rejected in bulk review";
/** How many individual failures the response lists (the counts cover all of them). */
const MAX_LISTED_FAILURES = 50;
/** Each batch is one transaction: allow for a few hundred question inserts. */
const TX_OPTIONS = { maxWait: 10_000, timeout: 120_000 };

export type BulkAction = "approve" | "reject";
export type ReviewableStatus = (typeof REVIEWABLE_STATUSES)[number];
type SkipCode = PromoteError["code"];

export interface BulkResult {
  /** Drafts the request covered (ids sent, or drafts matching the filter). */
  matched: number;
  approved: number;
  rejected: number;
  /** Drafts left as they were: no longer pending, or not publishable. */
  skipped: number;
  skippedBy: Partial<Record<SkipCode, number>>;
  /** The first few skipped drafts that need a reviewer's attention (not plain "no longer pending"). */
  failures: Array<{ id: string; code: SkipCode; message: string }>;
}

type Tx = Prisma.TransactionClient;

/**
 * Approves or rejects many drafts with the same rules and side effects as the single actions.
 * With `ids` (at most BULK_BATCH_SIZE) the batch is one transaction. With `filter` the server
 * pages through every draft matching it (created before the request started) in batches of
 * BULK_BATCH_SIZE, one transaction each. Drafts that are no longer pending, and (for approve)
 * drafts that fail the contract, topic or duplicate checks, are skipped and counted.
 */
export async function bulkReview(
  db: Database,
  input: {
    action: BulkAction;
    reviewerId: string;
    reason?: string;
    ids?: string[];
    filter?: { status: ReviewableStatus };
  },
): Promise<BulkResult> {
  const result: BulkResult = {
    matched: 0,
    approved: 0,
    rejected: 0,
    skipped: 0,
    skippedBy: {},
    failures: [],
  };
  const skip = (id: string, code: SkipCode, message: string) => {
    result.skipped += 1;
    result.skippedBy[code] = (result.skippedBy[code] ?? 0) + 1;
    if (code !== "NOT_REVIEWABLE" && result.failures.length < MAX_LISTED_FAILURES) {
      result.failures.push({ id, code, message });
    }
  };
  const runBatch = async (ids: string[]) => {
    result.matched += ids.length;
    if (input.action === "approve") await approveBatch(db, ids, input.reviewerId, result, skip);
    else
      await rejectBatch(
        db,
        ids,
        input.reviewerId,
        input.reason ?? DEFAULT_BULK_REJECT_REASON,
        result,
        skip,
      );
  };

  if (input.ids) {
    const ids = [...new Set(input.ids)];
    if (ids.length > BULK_BATCH_SIZE) throw new RangeError("too many ids");
    await runBatch(ids);
    return result;
  }

  // Draft ids are UUIDv7 (time-ordered), so an id cursor walks the queue in creation order and
  // never revisits a draft that was skipped and stays in the filter.
  const startedAt = new Date();
  let cursor: string | undefined;
  for (;;) {
    const page = await db.questionDraft.findMany({
      where: {
        status: input.filter!.status,
        createdAt: { lte: startedAt },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: "asc" },
      take: BULK_BATCH_SIZE,
      select: { id: true },
    });
    if (page.length === 0) break;
    await runBatch(page.map((row) => row.id));
    cursor = page.at(-1)!.id;
    if (page.length < BULK_BATCH_SIZE) break;
  }
  return result;
}

/** Locks the drafts that are still pending; the rest are skipped by the caller. */
async function lockReviewable(tx: Tx, ids: string[]): Promise<Set<string>> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id::text AS id FROM question_drafts
     WHERE id = ANY(${ids}::uuid[])
       AND status::text = ANY(${[...REVIEWABLE_STATUSES]}::text[])
     ORDER BY id
       FOR UPDATE`;
  return new Set(rows.map((row) => row.id));
}

async function rejectBatch(
  db: Database,
  ids: string[],
  reviewerId: string,
  reason: string,
  result: BulkResult,
  skip: (id: string, code: SkipCode, message: string) => void,
) {
  const found = new Map(
    (
      await db.questionDraft.findMany({
        where: { id: { in: ids } },
        select: { id: true, status: true },
      })
    ).map((row) => [row.id, row.status]),
  );
  const rejected = await db.$transaction(async (tx) => {
    const pending = [...(await lockReviewable(tx, ids))];
    if (pending.length === 0) return pending;
    await tx.questionDraft.updateMany({
      where: { id: { in: pending } },
      data: {
        status: "REJECTED",
        rejectReason: reason,
        reviewedById: reviewerId,
        reviewedAt: new Date(),
      },
    });
    await tx.auditLog.createMany({
      data: pending.map((id) => ({
        actorId: reviewerId,
        actorType: "staff",
        action: "draft.reject",
        entity: "question_drafts",
        entityId: id,
        after: { reason, bulk: true },
      })),
    });
    return pending;
  }, TX_OPTIONS);
  result.rejected += rejected.length;
  const done = new Set(rejected);
  for (const id of ids) {
    if (done.has(id)) continue;
    const status = found.get(id);
    if (status === undefined) skip(id, "NOT_FOUND", "draft not found");
    else
      skip(
        id,
        "NOT_REVIEWABLE",
        `draft is ${status === "REJECTED" || status === "APPROVED" ? status : "no longer pending"}`,
      );
  }
}

async function approveBatch(
  db: Database,
  ids: string[],
  reviewerId: string,
  result: BulkResult,
  skip: (id: string, code: SkipCode, message: string) => void,
) {
  const drafts = await db.questionDraft.findMany({
    where: { id: { in: ids } },
    select: { id: true, status: true, payload: true, confidence: true },
  });
  const byId = new Map(drafts.map((draft) => [draft.id, draft]));
  for (const id of ids) if (!byId.has(id)) skip(id, "NOT_FOUND", "draft not found");

  // Resolve every topic path in the batch with one query.
  const paths = new Set<string>();
  for (const draft of drafts) {
    const topicPaths = (draft.payload as { topicPaths?: unknown })?.topicPaths;
    if (Array.isArray(topicPaths)) for (const path of topicPaths) paths.add(String(path));
  }
  const { byPath } = await topicIds(db, [...paths]);

  // Checks outside the transaction (the maths rendering takes time).
  const prepared: PreparedDraft[] = [];
  for (const draft of drafts) {
    if (!isReviewable(draft.status)) {
      skip(draft.id, "NOT_REVIEWABLE", `draft is ${draft.status}`);
      continue;
    }
    try {
      prepared.push(await prepareDraft(db, draft, undefined, byPath));
    } catch (error) {
      if (!(error instanceof PromoteError)) throw error;
      skip(draft.id, error.code, error.message);
    }
  }
  if (prepared.length === 0) return;

  const outcomes = await db.$transaction(async (tx) => {
    const pending = await lockReviewable(
      tx,
      prepared.map((p) => p.draft.id),
    );
    const existing = await tx.question.findMany({
      where: { contentHash: { in: prepared.map((p) => p.hash) } },
      select: { contentHash: true, number: true },
    });
    const taken = new Map(existing.map((q) => [q.contentHash, `Q#${q.number}`]));
    const out: Array<
      { id: string; ok: true } | { id: string; ok: false; code: SkipCode; message: string }
    > = [];
    for (const item of prepared) {
      const id = item.draft.id;
      if (!pending.has(id)) {
        out.push({ id, ok: false, code: "NOT_REVIEWABLE", message: "draft is no longer pending" });
        continue;
      }
      const clash = taken.get(item.hash);
      if (clash) {
        out.push({
          id,
          ok: false,
          code: "DUPLICATE",
          message: `same question already exists (${clash})`,
        });
        continue;
      }
      const question = await publishPrepared(tx, item, reviewerId, { bulk: true });
      // Two drafts in one batch with the same content: the first one wins.
      taken.set(item.hash, `Q#${question.number}`);
      out.push({ id, ok: true });
    }
    return out;
  }, TX_OPTIONS);

  for (const outcome of outcomes) {
    if (outcome.ok) result.approved += 1;
    else skip(outcome.id, outcome.code, outcome.message);
  }
}
