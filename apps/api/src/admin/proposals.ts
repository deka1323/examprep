import type { Database } from "@examprep/db";
import { examCycleProposalSchema } from "@examprep/shared";
import { z } from "zod";

import { audit } from "./audit.ts";
import type { AdminApp, AdminDeps } from "./context.ts";
import { readBody } from "./http.ts";

export class ProposalError extends Error {
  constructor(
    readonly code: "NOT_FOUND" | "NOT_PENDING" | "INVALID_PAYLOAD" | "UNKNOWN_EXAM" | "UNSUPPORTED",
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

/**
 * Applies an approved exam-cycle proposal: creates or updates the cycle, then each proposed
 * event (matched on type and paper), marking every date as verified by the reviewer with the
 * source document it came from. Events the proposal does not mention are left as they are.
 */
export async function applyExamCycleProposal(
  db: Database,
  input: { proposalId: string; reviewerId: string; editedProposal?: unknown },
): Promise<{ cycleId: string; events: number }> {
  const proposal = await db.changeProposal.findUnique({ where: { id: input.proposalId } });
  if (!proposal) throw new ProposalError("NOT_FOUND", "proposal not found");
  if (proposal.status !== "PENDING")
    throw new ProposalError("NOT_PENDING", `proposal is ${proposal.status}`);
  if (proposal.entity !== "exam_cycles")
    throw new ProposalError("UNSUPPORTED", `cannot apply ${proposal.entity}`);

  const parsed = examCycleProposalSchema.safeParse(input.editedProposal ?? proposal.proposed);
  if (!parsed.success) {
    throw new ProposalError(
      "INVALID_PAYLOAD",
      "proposal does not match the contract",
      parsed.error.issues,
    );
  }
  const value = parsed.data;
  const exam = await db.exam.findUnique({
    where: { code: value.examCode },
    include: { papers: true },
  });
  if (!exam) throw new ProposalError("UNKNOWN_EXAM", `no exam with code ${value.examCode}`);
  const paperIds = new Map(exam.papers.map((paper) => [paper.code, paper.id]));
  const unknownPapers = value.events
    .map((event) => event.paperCode)
    .filter((code) => code && !paperIds.has(code));
  if (unknownPapers.length)
    throw new ProposalError("INVALID_PAYLOAD", "unknown paper codes", unknownPapers);

  const now = new Date();
  return db.$transaction(async (tx) => {
    const cycleData = {
      year: value.year,
      status: value.status,
      ...(value.vacancies !== null ? { vacancies: value.vacancies } : {}),
      ...(value.officialUrl ? { officialUrl: value.officialUrl } : {}),
      ...(value.notificationUrl ? { notificationUrl: value.notificationUrl } : {}),
    };
    const cycle = await tx.examCycle.upsert({
      where: { examId_label: { examId: exam.id, label: value.label } },
      create: { examId: exam.id, label: value.label, ...cycleData },
      update: cycleData,
    });

    for (const event of value.events) {
      const examPaperId = event.paperCode ? paperIds.get(event.paperCode)! : null;
      const data = {
        startsAt: new Date(event.startsAt),
        endsAt: event.endsAt ? new Date(event.endsAt) : null,
        isTentative: event.isTentative,
        titleEn: event.titleEn,
        linkUrl: event.linkUrl,
        sourceDocumentId: proposal.sourceDocumentId,
        verifiedAt: now,
        verifiedById: input.reviewerId,
      };
      const existing = await tx.examEvent.findFirst({
        where: { cycleId: cycle.id, type: event.type, examPaperId },
      });
      if (existing) await tx.examEvent.update({ where: { id: existing.id }, data });
      else
        await tx.examEvent.create({
          data: { cycleId: cycle.id, type: event.type, examPaperId, ...data },
        });
    }

    await tx.changeProposal.update({
      where: { id: proposal.id },
      data: {
        status: "APPROVED",
        reviewedById: input.reviewerId,
        reviewedAt: now,
        proposed: value as object,
      },
    });
    // Reminders and alerts to students preparing for this exam react to this event.
    await tx.outboxEvent.create({
      data: {
        type: "exam_cycle.updated",
        aggregateId: cycle.id,
        payload: { cycleId: cycle.id, examCode: exam.code },
      },
    });
    await audit(tx, {
      actorId: input.reviewerId,
      action: input.editedProposal ? "proposal.approve_edited" : "proposal.approve",
      entity: "change_proposals",
      entityId: proposal.id,
      before: proposal.current,
      after: value,
    });
    return { cycleId: cycle.id, events: value.events.length };
  });
}

export function registerProposals(app: AdminApp, { db }: AdminDeps) {
  app.get("/proposals", async (c) => {
    const status = z
      .enum(["PENDING", "APPROVED", "REJECTED", "SUPERSEDED"])
      .default("PENDING")
      .safeParse(c.req.query("status") ?? undefined);
    if (!status.success) return c.json({ error: "VALIDATION" }, 400);
    const proposals = await db.changeProposal.findMany({
      where: { status: status.data },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
      include: {
        sourceDocument: {
          select: {
            url: true,
            title: true,
            kind: true,
            fetchedAt: true,
            source: { select: { name: true, kind: true } },
          },
        },
      },
    });
    return c.json(proposals);
  });

  app.post("/proposals/:id/approve", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(c, z.object({ proposed: z.unknown().optional() }).strict());
    if (!body.ok) return body.response;
    try {
      const result = await applyExamCycleProposal(db, {
        proposalId: id.data,
        reviewerId: c.get("staff").id,
        editedProposal: body.data.proposed,
      });
      return c.json(result);
    } catch (error) {
      if (error instanceof ProposalError) {
        const status = {
          NOT_FOUND: 404,
          NOT_PENDING: 409,
          UNSUPPORTED: 422,
          INVALID_PAYLOAD: 422,
          UNKNOWN_EXAM: 422,
        } as const;
        return c.json(
          { error: error.code, message: error.message, details: error.details },
          status[error.code],
        );
      }
      throw error;
    }
  });

  app.post("/proposals/:id/reject", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const body = await readBody(
      c,
      z.object({ reason: z.string().trim().min(3).max(500) }).strict(),
    );
    if (!body.ok) return body.response;
    const proposal = await db.changeProposal.findUnique({
      where: { id: id.data },
      select: { status: true },
    });
    if (!proposal) return c.json({ error: "NOT_FOUND" }, 404);
    if (proposal.status !== "PENDING")
      return c.json({ error: "NOT_PENDING", message: `proposal is ${proposal.status}` }, 409);
    await db.$transaction(async (tx) => {
      await tx.changeProposal.update({
        where: { id: id.data },
        data: { status: "REJECTED", reviewedById: c.get("staff").id, reviewedAt: new Date() },
      });
      await audit(tx, {
        actorId: c.get("staff").id,
        action: "proposal.reject",
        entity: "change_proposals",
        entityId: id.data,
        after: { reason: body.data.reason },
      });
    });
    return c.json({ ok: true });
  });
}
