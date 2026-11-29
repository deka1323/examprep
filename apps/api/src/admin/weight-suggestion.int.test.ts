import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime, jsonRequest, signIn } from "../../test/runtime.ts";
import { ensureOwner } from "../owner.ts";

const { runtime } = createTestRuntime();
let cookie = "";
const ids = {} as Record<
  "paper" | "maths" | "gk" | "percentage" | "ratio" | "history" | "algebra",
  string
>;
let counter = 0;

async function topic(subjectId: string, path: string, nameEn: string) {
  const slug = path.split("/").at(-1)!;
  return (await runtime.db.topic.create({ data: { subjectId, slug, nameEn, path, depth: 1 } })).id;
}

/** An imported official paper: `topics` lists each question's topic id. */
async function paper(year: number, topics: string[]) {
  await runtime.db.referenceCollection.create({
    data: {
      name: `Paper ${year}`,
      kind: "OFFICIAL_PAPER",
      rights: "OFFICIAL",
      examPaperId: ids.paper,
      year,
      url: `https://example.test/${year}.pdf`,
      status: "DONE",
      questions: {
        create: topics.map((topicId) => {
          counter += 1;
          return {
            examPaperId: ids.paper,
            year,
            topicId,
            format: "SINGLE_CHOICE" as const,
            stemEn: `Question ${counter}?`,
            contentHash: `ref-${counter}`,
          };
        }),
      },
    },
  });
}

async function publishedSyllabus(questionCounts: [number | null, number | null]) {
  const created = await jsonRequest(
    runtime,
    "POST",
    `/admin/v1/papers/${ids.paper}/syllabi`,
    {},
    cookie,
  );
  const { id } = (await created.json()) as { id: string };
  await jsonRequest(runtime, "PATCH", `/admin/v1/syllabi/${id}`, { totalQuestions: 20 }, cookie);
  await jsonRequest(
    runtime,
    "PUT",
    `/admin/v1/syllabi/${id}/structure`,
    {
      subjects: [
        {
          subjectId: ids.maths,
          questionCount: questionCounts[0],
          weightagePct: 50,
          topics: [{ topicId: ids.percentage }, { topicId: ids.ratio }],
        },
        {
          subjectId: ids.gk,
          questionCount: questionCounts[1],
          weightagePct: 50,
          topics: [{ topicId: ids.history }],
        },
      ],
    },
    cookie,
  );
  expect(
    (await jsonRequest(runtime, "POST", `/admin/v1/syllabi/${id}/publish`, {}, cookie)).status,
  ).toBe(200);
  return id;
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, subjects, topics, syllabi, questions, reference_collections, audit_logs, outbox_events RESTART IDENTITY CASCADE",
  );
  await ensureOwner(runtime, {
    email: "owner@example.test",
    password: "a-long-test-password",
    name: "Owner",
  });
  cookie = await signIn(runtime, "owner@example.test", "a-long-test-password");
  const body = await runtime.db.recruitmentBody.create({ data: { code: "SLRC", nameEn: "SLRC" } });
  const exam = await runtime.db.exam.create({
    data: {
      code: "ADRE_G4",
      slug: "adre-g4",
      nameEn: "ADRE Grade IV",
      category: "GENERAL_ADMINISTRATION",
      bodyId: body.id,
      papers: { create: [{ code: "HSLC", nameEn: "HSLC level" }] },
    },
    include: { papers: true },
  });
  ids.paper = exam.papers[0]!.id;
  ids.maths = (
    await runtime.db.subject.create({ data: { code: "MATHS", nameEn: "Mathematics" } })
  ).id;
  ids.gk = (
    await runtime.db.subject.create({ data: { code: "GK", nameEn: "General Knowledge" } })
  ).id;
  ids.percentage = await topic(ids.maths, "maths/percentage", "Percentage");
  ids.ratio = await topic(ids.maths, "maths/ratio", "Ratio");
  ids.algebra = await topic(ids.maths, "maths/algebra", "Algebra");
  ids.history = await topic(ids.gk, "gk/assam-history", "History of Assam");
});

beforeEach(async () => {
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE syllabi, reference_collections RESTART IDENTITY CASCADE",
  );
});

afterAll(async () => {
  await runtime.close();
});

describe("syllabus weight suggestion", () => {
  it("previews weights from the imported papers, then saves them as a new draft", async () => {
    const live = await publishedSyllabus([null, null]);
    await paper(2024, [
      ...Array<string>(9).fill(ids.percentage),
      ids.ratio,
      ids.algebra, // outside the syllabus: reported, not counted
      ...Array<string>(5).fill(ids.history),
    ]);

    const preview = await jsonRequest(
      runtime,
      "GET",
      `/admin/v1/syllabi/${live}/suggestion`,
      undefined,
      cookie,
    );
    expect(preview.status).toBe(200);
    const suggestion = (await preview.json()) as {
      counted: number;
      countsMode: string;
      outside: Array<{ path: string; count: number }>;
      subjects: Array<{ suggestedCount: number; topics: Array<{ suggestedWeight: number }> }>;
    };
    expect(suggestion.counted).toBe(15);
    expect(suggestion.countsMode).toBe("suggested");
    expect(suggestion.outside).toEqual([
      expect.objectContaining({ path: "maths/algebra", count: 1 }),
    ]);
    const [maths] = suggestion.subjects;
    expect(maths!.topics[0]!.suggestedWeight).toBeGreaterThan(maths!.topics[1]!.suggestedWeight);
    expect(suggestion.subjects.reduce((sum, s) => sum + s.suggestedCount, 0)).toBe(20);

    const applied = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/syllabi/${live}/suggestion/apply`,
      {},
      cookie,
    );
    expect(applied.status).toBe(201);
    const draft = (await applied.json()) as { id: string; version: number };
    expect(draft.version).toBe(2);

    const saved = await runtime.db.syllabus.findUniqueOrThrow({
      where: { id: draft.id },
      include: { subjects: { include: { topics: true }, orderBy: { sortOrder: "asc" } } },
    });
    expect(saved.status).toBe("DRAFT");
    expect(saved.notes).toContain("2024 (15)");
    expect(saved.subjects.map((s) => s.questionCount)).toEqual(
      suggestion.subjects.map((s) => s.suggestedCount),
    );
    expect(
      Number(saved.subjects[0]!.topics.find((t) => t.topicId === ids.percentage)!.weight),
    ).toBe(maths!.topics[0]!.suggestedWeight);
    // The live version is untouched.
    const original = await runtime.db.syllabus.findUniqueOrThrow({ where: { id: live } });
    expect(original.status).toBe("PUBLISHED");

    // A second apply from the live version points at the open draft instead of making another.
    const again = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/syllabi/${live}/suggestion/apply`,
      {},
      cookie,
    );
    expect(again.status).toBe(409);
    expect(((await again.json()) as { draftId: string }).draftId).toBe(draft.id);

    // Applying to the draft itself rewrites it in place.
    const inPlace = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/syllabi/${draft.id}/suggestion/apply`,
      {},
      cookie,
    );
    expect(inPlace.status).toBe(200);
  });

  it("never overwrites official subject counts", async () => {
    const live = await publishedSyllabus([12, 8]);
    await paper(2024, [...Array<string>(18).fill(ids.percentage), ids.history, ids.history]);
    const preview = await jsonRequest(
      runtime,
      "GET",
      `/admin/v1/syllabi/${live}/suggestion`,
      undefined,
      cookie,
    );
    const suggestion = (await preview.json()) as {
      countsMode: string;
      subjects: Array<{ suggestedCount: number }>;
    };
    expect(suggestion.countsMode).toBe("official");
    expect(suggestion.subjects.map((s) => s.suggestedCount)).toEqual([12, 8]);
  });

  it("refuses to save a suggestion with no past papers", async () => {
    const live = await publishedSyllabus([null, null]);
    const applied = await jsonRequest(
      runtime,
      "POST",
      `/admin/v1/syllabi/${live}/suggestion/apply`,
      {},
      cookie,
    );
    expect(applied.status).toBe(409);
    expect(((await applied.json()) as { error: string }).error).toBe("NO_DATA");
  });
});
