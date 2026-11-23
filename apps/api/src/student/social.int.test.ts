import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";

const { runtime, sentCodes } = createTestRuntime();
const ids: Record<string, string> = {};

async function call<T>(method: string, path: string, body: unknown, token: string, status = 200) {
  const res = await runtime.app.request(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await res.json();
  expect(res.status, JSON.stringify(payload)).toBe(status);
  return payload as T;
}

async function guest() {
  return (
    await runtime.app.request("/api/auth/sign-in/anonymous", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
  ).headers.get("set-auth-token")!;
}

async function member(phone: string, name: string) {
  const anon = await guest();
  await call("POST", "/api/auth/phone-number/send-otp", { phoneNumber: phone }, anon);
  const res = await runtime.app.request("/api/auth/phone-number/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${anon}` },
    body: JSON.stringify({ phoneNumber: phone, code: sentCodes.get(phone) }),
  });
  const token = res.headers.get("set-auth-token")!;
  await call("PUT", "/v1/me/profile", { displayName: name }, token);
  return token;
}

type Question = { id: string; correctOption: number };

async function play(
  token: string,
  quizId: string,
  questions: Question[],
  right: number,
  durationMs: number,
) {
  const now = new Date().toISOString();
  return call(
    "POST",
    "/v1/attempts",
    {
      clientAttemptId: crypto.randomUUID(),
      kind: "QUIZ",
      quizId,
      language: "EN",
      startedAt: now,
      durationMs,
      answers: questions.map((q, position) => ({
        questionId: q.id,
        position,
        selectedOption: position < right ? q.correctOption : (q.correctOption + 1) % 2,
        timeMs: 1000,
        answeredAt: now,
      })),
    },
    token,
  );
}

beforeAll(async () => {
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, subjects, topics, questions, quizzes, groups, outbox_events RESTART IDENTITY CASCADE",
  );
  const subject = await runtime.db.subject.create({ data: { code: "GK", nameEn: "GK" } });
  const topic = await runtime.db.topic.create({
    data: { subjectId: subject.id, slug: "g", nameEn: "G", path: "gk/g", depth: 1 },
  });
  for (let i = 0; i < 6; i++) {
    await runtime.db.question.create({
      data: {
        origin: "GENERATED",
        status: "PUBLISHED",
        difficulty: "EASY",
        correctOption: 0,
        contentHash: `s-${i}`,
        translations: { create: [{ language: "EN", stem: `Q${i}`, options: ["a", "b"] }] },
        topics: { create: { topicId: topic.id } },
      },
    });
  }
  ids.topic = topic.id;
});

afterAll(async () => {
  await runtime.close();
});

describe("challenges", () => {
  it("lets friends (even guests) play the same set once, and ranks them", async () => {
    const asha = await member("+919833333331", "Asha");
    const created = await call<{ inviteCode: string; questionCount: number }>(
      "POST",
      "/v1/challenges",
      { topicId: ids.topic, questionCount: 5 },
      asha,
      201,
    );
    expect(created.questionCount).toBe(5);

    type View = {
      quizId: string;
      creator: string;
      open: boolean;
      played: boolean;
      questions: Question[] | null;
      board: Array<{ name: string; correct: number; isMe: boolean }>;
    };
    const mine = await call<View>(
      "GET",
      `/v1/challenges/${created.inviteCode.toLowerCase()}`,
      undefined,
      asha,
    );
    expect(mine).toMatchObject({ creator: "Asha", open: true, played: false });
    await play(asha, mine.quizId, mine.questions!, 3, 60_000);

    const friend = await guest(); // opened the WhatsApp link without signing up
    const view = await call<View>("GET", `/v1/challenges/${created.inviteCode}`, undefined, friend);
    expect(view.questions!.map((q) => q.id)).toEqual(mine.questions!.map((q) => q.id)); // same set
    await play(friend, view.quizId, view.questions!, 5, 90_000);

    const after = await call<View>(
      "GET",
      `/v1/challenges/${created.inviteCode}`,
      undefined,
      friend,
    );
    expect(after.played).toBe(true);
    expect(after.questions).toBeNull(); // one go each
    expect(after.board.map((r) => [r.name, r.correct, r.isMe])).toEqual([
      ["Aspirant", 5, true],
      ["Asha", 3, false],
    ]);

    // Playing again doesn't change the board: the first go counts.
    await play(friend, view.quizId, view.questions!, 0, 10_000);
    const again = await call<View>("GET", `/v1/challenges/${created.inviteCode}`, undefined, asha);
    expect(again.board.map((r) => r.correct)).toEqual([5, 3]);

    const list = await call<Array<{ inviteCode: string; players: number }>>(
      "GET",
      "/v1/challenges",
      undefined,
      asha,
    );
    expect(list[0]).toMatchObject({ inviteCode: created.inviteCode });
  });
});

describe("groups", () => {
  it("needs an account, shares by code, ranks the week, and hands over when the owner leaves", async () => {
    expect(
      (
        await runtime.app.request("/v1/groups", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${await guest()}` },
          body: JSON.stringify({ name: "Study" }),
        })
      ).status,
    ).toBe(403);

    const owner = await member("+919844444441", "Owner");
    const ravi = await member("+919844444442", "Ravi");
    const mita = await member("+919844444443", "Mita");
    const group = await call<{ id: string; inviteCode: string }>(
      "POST",
      "/v1/groups",
      { name: "Barpeta batch" },
      owner,
      201,
    );
    await call("POST", "/v1/groups/join", { code: group.inviteCode.toLowerCase() }, ravi);
    await call("POST", "/v1/groups/join", { code: group.inviteCode }, ravi); // twice is fine
    await call("POST", "/v1/groups/join", { code: group.inviteCode }, mita);

    // Ravi practises this week. Mita shows only as "Aspirant" on public boards, but members still
    // see her name inside the group.
    const view = await call<{ quizId: string; questions: Question[] }>(
      "GET",
      `/v1/challenges/${(await call<{ inviteCode: string }>("POST", "/v1/challenges", { topicId: ids.topic, questionCount: 5 }, ravi, 201)).inviteCode}`,
      undefined,
      ravi,
    );
    await play(ravi, view.quizId, view.questions, 4, 30_000);
    await call("PUT", "/v1/me/profile", { leaderboardVisibility: "GROUPS_ONLY" }, mita);

    type Group = {
      role: string;
      members: Array<{ rank: number; name: string; weekPoints: number; role: string }>;
    };
    const seen = await call<Group>("GET", `/v1/groups/${group.id}`, undefined, owner);
    expect(seen.members[0]).toMatchObject({ rank: 1, name: "Ravi", weekPoints: 8 });
    expect(seen.members.map((m) => m.name).sort()).toEqual(["Mita", "Owner", "Ravi"]);

    const mine = await call<Array<{ name: string; members: number }>>(
      "GET",
      "/v1/groups",
      undefined,
      mita,
    );
    expect(mine).toEqual([expect.objectContaining({ name: "Barpeta batch", members: 3 })]);

    // Only the owner removes people; the owner leaving hands the group on.
    const raviMe = await call<{ id: string }>("GET", "/v1/me", undefined, ravi);
    await call("DELETE", `/v1/groups/${group.id}/members/${raviMe.id}`, undefined, mita, 403);
    await call("POST", `/v1/groups/${group.id}/leave`, {}, owner);
    const handed = await call<Group>("GET", `/v1/groups/${group.id}`, undefined, ravi);
    expect(handed.role).toBe("OWNER");
    await call("GET", `/v1/groups/${group.id}`, undefined, owner, 404);
  });
});
