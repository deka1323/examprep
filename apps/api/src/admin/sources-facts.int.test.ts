import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
let cookie = "";
let examId = "";
let documentId = "";

const proposal = {
  examCode: "AP_CONSTABLE_UB",
  label: "Constable (UB) 2027",
  year: 2027,
  status: "NOTIFIED",
  vacancies: 1200,
  officialUrl: "https://slprbassam.in",
  notificationUrl: null,
  events: [
    {
      type: "APPLICATION_START",
      paperCode: null,
      titleEn: null,
      startsAt: "2027-01-20T00:00:00+05:30",
      endsAt: null,
      isTentative: false,
      linkUrl: null,
    },
    {
      type: "EXAM",
      paperCode: "WRITTEN",
      titleEn: "Written test",
      startsAt: "2027-04-12T00:00:00+05:30",
      endsAt: null,
      isTentative: true,
      linkUrl: null,
    },
  ],
};

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, exam_cycles, exam_events, sources, source_documents, change_proposals, subjects, topics, fact_entries, audit_logs, outbox_events RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  cookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
  const body = await runtime.db.recruitmentBody.create({
    data: { code: "SLPRB", nameEn: "SLPRB" },
  });
  const exam = await runtime.db.exam.create({
    data: {
      code: "AP_CONSTABLE_UB",
      slug: "ap-constable-ub",
      nameEn: "Assam Police Constable (UB)",
      category: "POLICE",
      bodyId: body.id,
      papers: { create: [{ code: "WRITTEN", nameEn: "Written" }] },
    },
  });
  examId = exam.id;
});

beforeEach(async () => {
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE exam_cycles, exam_events, sources, source_documents, change_proposals RESTART IDENTITY CASCADE",
  );
  const source = await runtime.db.source.create({
    data: { name: "SLPRB", kind: "OFFICIAL", url: "https://slprbassam.in/notices" },
  });
  const document = await runtime.db.sourceDocument.create({
    data: {
      sourceId: source.id,
      url: "https://slprbassam.in/docs/advt.pdf",
      kind: "PDF",
      contentHash: "h",
      storageKey: "k",
    },
  });
  documentId = document.id;
});

afterAll(async () => {
  await runtime.close();
});

async function propose(proposed: unknown) {
  return runtime.db.changeProposal.create({
    data: {
      entity: "exam_cycles",
      proposed: proposed as object,
      summary: "Constable 2027",
      confidence: 0.9,
      sourceDocumentId: documentId,
    },
  });
}

describe("exam-date proposals", () => {
  it("approving creates the cycle and its verified dates, with the source document", async () => {
    const p = await propose(proposal);
    const list = await jsonRequest(runtime, "GET", "/admin/v1/proposals", undefined, cookie);
    expect(((await list.json()) as unknown[]).length).toBe(1);

    const res = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/proposals/${p.id}/approve`,
      {},
      cookie,
    );
    expect(res.status).toBe(200);
    const cycle = await runtime.db.examCycle.findFirstOrThrow({
      where: { examId },
      include: { events: { include: { examPaper: true }, orderBy: { startsAt: "asc" } } },
    });
    expect(cycle).toMatchObject({
      label: "Constable (UB) 2027",
      vacancies: 1200,
      status: "NOTIFIED",
    });
    expect(cycle.events.map((e) => e.type)).toEqual(["APPLICATION_START", "EXAM"]);
    expect(cycle.events[1]!.examPaper?.code).toBe("WRITTEN");
    expect(cycle.events[0]!.startsAt.toISOString()).toBe("2027-01-19T18:30:00.000Z"); // midnight IST
    expect(cycle.events.every((e) => e.verifiedAt && e.sourceDocumentId === documentId)).toBe(true);
    expect(
      await runtime.db.outboxEvent.count({
        where: { type: "exam_cycle.updated", aggregateId: cycle.id },
      }),
    ).toBe(1);
    expect(
      (await jsonRequest(runtime, "POST", `/admin/v1/proposals/${p.id}/approve`, {}, cookie))
        .status,
    ).toBe(409);
  });

  it("a later proposal for the same cycle updates its dates instead of duplicating them", async () => {
    await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/proposals/${(await propose(proposal)).id}/approve`,
      {},
      cookie,
    );
    const moved = structuredClone(proposal);
    moved.events[1]!.startsAt = "2027-05-02T00:00:00+05:30";
    moved.events[1]!.isTentative = false;
    await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/proposals/${(await propose(moved)).id}/approve`,
      {},
      cookie,
    );
    const exams = await runtime.db.examEvent.findMany({ where: { type: "EXAM" } });
    expect(exams).toHaveLength(1);
    expect(exams[0]).toMatchObject({ isTentative: false });
    expect(exams[0]!.startsAt.toISOString()).toBe("2027-05-01T18:30:00.000Z");
    expect(await runtime.db.examCycle.count()).toBe(1);
  });

  it("the reviewer can correct a date before approving; corrections are validated", async () => {
    const p = await propose(proposal);
    const bad = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/proposals/${p.id}/approve`,
      { proposed: { ...proposal, events: [{ ...proposal.events[0], paperCode: "NOPE" }] } },
      cookie,
    );
    expect(bad.status).toBe(422);
    const corrected = structuredClone(proposal);
    corrected.events[0]!.startsAt = "2027-01-22T00:00:00+05:30";
    expect(
      (
        await jsonRequest(
          runtime,
          "POST",
          `/admin/v1/proposals/${p.id}/approve`,
          { proposed: corrected },
          cookie,
        )
      ).status,
    ).toBe(200);
    const start = await runtime.db.examEvent.findFirstOrThrow({
      where: { type: "APPLICATION_START" },
    });
    expect(start.startsAt.toISOString()).toBe("2027-01-21T18:30:00.000Z");
    expect(await runtime.db.auditLog.count({ where: { action: "proposal.approve_edited" } })).toBe(
      1,
    );
  });

  it("rejecting needs a reason and leaves live data alone", async () => {
    const p = await propose(proposal);
    expect(
      (await jsonRequest(runtime, "POST", `/admin/v1/proposals/${p.id}/reject`, {}, cookie)).status,
    ).toBe(400);
    expect(
      (
        await jsonRequest(
          runtime,
          "POST",
          `/admin/v1/proposals/${p.id}/reject`,
          { reason: "dates are for 2026" },
          cookie,
        )
      ).status,
    ).toBe(200);
    expect(await runtime.db.examCycle.count()).toBe(0);
  });
});

describe("sources", () => {
  it("creates a source with trust from its kind, refuses duplicates and non-web URLs", async () => {
    const res = await jsonRequest(
      runtime,
      "POST",
      "/admin/v1/sources",
      { name: "Assam Tribune", kind: "NEWS", url: "https://www.assamtribune.com/" },
      cookie,
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      trust: 0.6,
      crawlEveryMinutes: 1440,
      isEnabled: true,
    });
    expect(
      (
        await jsonRequest(
          runtime,
          "POST",
          "/admin/v1/sources",
          { name: "Again", kind: "NEWS", url: "https://www.assamtribune.com/" },
          cookie,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await jsonRequest(
          runtime,
          "POST",
          "/admin/v1/sources",
          { name: "Local", kind: "NEWS", url: "file:///etc/passwd" },
          cookie,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await jsonRequest(
          runtime,
          "POST",
          "/admin/v1/sources",
          { name: "Too often", kind: "NEWS", url: "https://x.example/", crawlEveryMinutes: 1 },
          cookie,
        )
      ).status,
    ).toBe(400);
  });
});

describe("fact base", () => {
  it("facts from the engine start unverified; verifying, editing and deleting are audited", async () => {
    const subject = await runtime.db.subject.create({
      data: { code: "GK", nameEn: "General Knowledge" },
    });
    const topic = await runtime.db.topic.create({
      data: {
        subjectId: subject.id,
        slug: "assam-history",
        nameEn: "History of Assam",
        path: "gk/assam-history",
        depth: 1,
      },
    });
    const engineFact = await runtime.db.factEntry.create({
      data: {
        topicId: topic.id,
        statementEn: "The Battle of Saraighat was fought in 1671 near Guwahati.",
        sourceUrl: "https://textbook.example/ch1",
      },
    });

    const topics = await jsonRequest(runtime, "GET", "/admin/v1/fact-topics", undefined, cookie);
    expect(((await topics.json()) as Array<{ facts: number; verified: number }>)[0]).toMatchObject({
      facts: 1,
      verified: 0,
    });

    const pending = await jsonRequest(
      runtime,
      "GET",
      `/admin/v1/facts?topicId=${topic.id}`,
      undefined,
      cookie,
    );
    expect(((await pending.json()) as unknown[]).length).toBe(1);

    expect(
      (
        await jsonRequest(
          runtime,
          "PATCH",
          `/admin/v1/facts/${engineFact.id}`,
          { verified: true },
          cookie,
        )
      ).status,
    ).toBe(200);
    expect(
      (await runtime.db.factEntry.findUniqueOrThrow({ where: { id: engineFact.id } })).verifiedAt,
    ).not.toBeNull();

    const manual = await jsonRequest(
      runtime,
      "POST",
      "/admin/v1/facts",
      {
        topicId: topic.id,
        statementEn: "Lachit Borphukan was the Ahom general at the Battle of Saraighat.",
        sourceUrl: "https://textbook.example/ch2",
      },
      cookie,
    );
    expect(manual.status).toBe(201);
    expect(((await manual.json()) as { verifiedAt: string | null }).verifiedAt).not.toBeNull();

    expect(
      (await jsonRequest(runtime, "DELETE", `/admin/v1/facts/${engineFact.id}`, undefined, cookie))
        .status,
    ).toBe(204);
    const actions = (
      await runtime.db.auditLog.findMany({
        where: { entity: "fact_entries" },
        orderBy: { createdAt: "asc" },
      })
    ).map((a) => a.action);
    expect(actions).toEqual(["fact.verify", "fact.create", "fact.delete"]);
  });
});
