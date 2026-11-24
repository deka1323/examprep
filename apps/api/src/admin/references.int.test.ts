import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
let cookie = "";
const ids = { paper: "", history: "", subject: "" };

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, subjects, topics, reference_collections, audit_logs, outbox_events RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  cookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
  const body = await runtime.db.recruitmentBody.create({ data: { code: "ADRE", nameEn: "ADRE" } });
  const exam = await runtime.db.exam.create({
    data: {
      code: "ADRE_G3",
      slug: "adre-grade-3",
      nameEn: "ADRE Grade III",
      category: "GENERAL_ADMINISTRATION",
      bodyId: body.id,
      papers: { create: [{ code: "HS", nameEn: "HS level" }] },
    },
    include: { papers: true },
  });
  ids.paper = exam.papers[0]!.id;
  const subject = await runtime.db.subject.create({
    data: { code: "GK", nameEn: "General knowledge" },
  });
  ids.subject = subject.id;
  const history = await runtime.db.topic.create({
    data: {
      subjectId: subject.id,
      slug: "assam-history",
      nameEn: "History of Assam",
      path: "gk/assam-history",
      depth: 1,
    },
  });
  ids.history = history.id;
  await runtime.db.topic.create({
    data: {
      subjectId: subject.id,
      parentId: history.id,
      slug: "ahom",
      nameEn: "Ahom kingdom",
      path: "gk/assam-history/ahom",
      depth: 2,
    },
  });
});

afterAll(async () => {
  await runtime.close();
});

const post = (body: unknown) =>
  jsonRequest(runtime, "POST", "/admin/v1/reference-collections", body, cookie);

describe("reference library", () => {
  it("adds a collection from a URL or pasted text, and refuses bad ones", async () => {
    const paper = {
      name: "ADRE Grade III 2023 (HS)",
      kind: "OFFICIAL_PAPER",
      rights: "OFFICIAL",
      examPaperId: ids.paper,
      year: 2023,
      url: "https://example.test/adre-2023.pdf",
    };
    const created = await post(paper);
    expect(created.status).toBe(201);
    expect(((await created.json()) as { status: string }).status).toBe("PENDING");
    expect((await post(paper)).status).toBe(409); // same URL again

    const teacher = await post({
      name: "Assam history set by a teacher",
      kind: "TEACHER",
      rights: "OWNED",
      text: "1. আহোম ৰাজ্যৰ প্ৰতিষ্ঠাপক কোন আছিল?\n(ক) চুকাফা (খ) চুহুংমুং (গ) ৰুদ্ৰ সিংহ (ঘ) গদাধৰ সিংহ",
      notes: "Written for us; rights assigned in the contract of 1 Nov 2026.",
    });
    expect(teacher.status).toBe(201);
    expect(await teacher.json()).not.toHaveProperty("text"); // pasted text is not echoed back

    // Neither or both of URL and text; official rights on non-official material; bad paper.
    for (const bad of [
      { name: "Nothing", kind: "OTHER", rights: "STYLE_ONLY" },
      { ...paper, url: "https://example.test/x.pdf", text: "x".repeat(30) },
      { name: "Coaching page", kind: "COACHING", rights: "OFFICIAL", url: "https://coach.test/q" },
      { ...paper, url: "https://example.test/y.pdf", examPaperId: crypto.randomUUID() },
      { ...paper, url: "file:///etc/passwd" },
    ]) {
      expect((await post(bad)).status).toBe(400);
    }

    const list = (await (
      await jsonRequest(runtime, "GET", "/admin/v1/reference-collections", undefined, cookie)
    ).json()) as Array<{ name: string; examPaper: { code: string } | null }>;
    expect(list.map((row) => row.name).sort()).toEqual([
      "ADRE Grade III 2023 (HS)",
      "Assam history set by a teacher",
    ]);
    expect(list.find((row) => row.examPaper)?.examPaper?.code).toBe("HS");

    const audits = await runtime.db.auditLog.count({
      where: { action: "reference.collection.create" },
    });
    expect(audits).toBe(2);
  });

  it("retries only a failed import", async () => {
    const failed = await runtime.db.referenceCollection.create({
      data: {
        name: "Dead link",
        kind: "PRACTICE_SITE",
        rights: "STYLE_ONLY",
        url: "https://gone.test/q",
        status: "FAILED",
        error: "not found",
      },
    });
    const retry = (id: string) =>
      jsonRequest(runtime, "POST", `/admin/v1/reference-collections/${id}/retry`, {}, cookie);
    expect((await retry(failed.id)).status).toBe(200);
    expect((await retry(failed.id)).status).toBe(409); // now pending
    const row = await runtime.db.referenceCollection.findUniqueOrThrow({
      where: { id: failed.id },
    });
    expect([row.status, row.error]).toEqual(["PENDING", null]);
  });

  it("browses, filters, excludes and counts coverage", async () => {
    const collection = await runtime.db.referenceCollection.create({
      data: {
        name: "Imported",
        kind: "OFFICIAL_PAPER",
        rights: "OFFICIAL",
        examPaperId: ids.paper,
        url: "https://example.test/imported.pdf",
        status: "DONE",
      },
    });
    const ahom = await runtime.db.topic.findUniqueOrThrow({
      where: { path: "gk/assam-history/ahom" },
    });
    const base = { collectionId: collection.id, examPaperId: ids.paper };
    const [statements, assamese] = await Promise.all([
      runtime.db.referenceQuestion.create({
        data: {
          ...base,
          topicId: ahom.id,
          format: "STATEMENT_BASED",
          stemEn: "Consider the following statements about the Ahoms…",
          optionsEn: ["1 only", "2 only", "Both", "Neither"],
          stemAs: "আহোমসকলৰ বিষয়ে তলৰ উক্তিসমূহ বিবেচনা কৰা…",
          optionsAs: ["কেৱল ১", "কেৱল ২", "দুয়োটা", "কোনোটোৱেই নহয়"],
          pattern: "which statements are correct",
          contentHash: "a",
        },
      }),
      runtime.db.referenceQuestion.create({
        data: {
          ...base,
          topicId: ids.history,
          format: "SINGLE_CHOICE",
          stemAs: "শৰাইঘাটৰ যুদ্ধ কোন চনত হৈছিল?",
          optionsAs: ["১৬৬১", "১৬৬৭", "১৬৭১", "১৬৮২"],
          pattern: "in which year",
          contentHash: "b",
        },
      }),
      runtime.db.referenceQuestion.create({
        data: {
          ...base,
          format: "SINGLE_CHOICE",
          stemEn: "Who wrote the Kirtan Ghosha?",
          optionsEn: ["Sankardeva", "Madhavdeva", "Bhattadeva", "Damodardeva"],
          contentHash: "c",
        },
      }),
    ]);

    const list = async (query: string) =>
      (await (
        await jsonRequest(
          runtime,
          "GET",
          `/admin/v1/reference-questions?${query}`,
          undefined,
          cookie,
        )
      ).json()) as { items: Array<{ id: string; topic: { path: string } | null }>; total: number };

    expect((await list(`collectionId=${collection.id}`)).total).toBe(3);
    // A topic includes its subtopics.
    expect((await list("topicPath=gk/assam-history")).items.map((row) => row.id).sort()).toEqual(
      [statements.id, assamese.id].sort(),
    );
    expect((await list("unclassified=true")).total).toBe(1);
    expect((await list("language=AS")).total).toBe(2);
    expect((await list("language=BOTH")).items.map((row) => row.id)).toEqual([statements.id]);
    expect((await list("format=STATEMENT_BASED")).items.map((row) => row.id)).toEqual([
      statements.id,
    ]);
    expect((await list("q=শৰাইঘাট")).items.map((row) => row.id)).toEqual([assamese.id]);
    expect((await list("q=which statements")).items.map((row) => row.id)).toEqual([statements.id]);
    expect(
      (
        await jsonRequest(
          runtime,
          "GET",
          "/admin/v1/reference-questions?format=ESSAY",
          undefined,
          cookie,
        )
      ).status,
    ).toBe(400);

    const exclude = await jsonRequest(
      runtime,
      "PATCH",
      `/admin/v1/reference-questions/${assamese.id}`,
      { isExcluded: true },
      cookie,
    );
    expect(exclude.status).toBe(200);
    expect((await list("language=AS")).total).toBe(1);
    expect((await list("excluded=true")).items.map((row) => row.id)).toEqual([assamese.id]);

    const coverage = (await (
      await jsonRequest(runtime, "GET", "/admin/v1/reference-coverage", undefined, cookie)
    ).json()) as Array<Record<string, unknown>>;
    expect(coverage).toEqual([
      {
        examPaperId: ids.paper,
        paper: "ADRE_G3 / HS",
        subject: "General knowledge",
        format: "STATEMENT_BASED",
        total: 1,
        assamese: 1,
        english: 1,
        unclassified: 0,
      },
      {
        examPaperId: ids.paper,
        paper: "ADRE_G3 / HS",
        subject: null,
        format: "SINGLE_CHOICE",
        total: 1,
        assamese: 0,
        english: 1,
        unclassified: 1,
      },
    ]);
  });
});
