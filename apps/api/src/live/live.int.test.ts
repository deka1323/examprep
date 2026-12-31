import type { AddressInfo } from "node:net";

import { io as connect, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createTestRuntime } from "../../test/runtime.ts";
import { timing } from "./engine.ts";
import { createLiveServer } from "./server.ts";

const { runtime, sentCodes } = createTestRuntime();
let live: ReturnType<typeof createLiveServer>;
let url = "";
const ids: Record<string, string> = {};
const sockets: Socket[] = [];

async function request<T>(
  method: string,
  path: string,
  body: unknown,
  token: string,
  status = 200,
) {
  const res = await runtime.app.request(path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const payload = await res.json();
  expect(res.status, JSON.stringify(payload)).toBe(status);
  return payload as T;
}

async function player(phone: string, name: string) {
  const anon = (
    await runtime.app.request("/api/auth/sign-in/anonymous", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
  ).headers.get("set-auth-token")!;
  await request("POST", "/api/auth/phone-number/send-otp", { phoneNumber: phone }, anon);
  const res = await runtime.app.request("/api/auth/phone-number/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${anon}` },
    body: JSON.stringify({ phoneNumber: phone, code: sentCodes.get(phone) }),
  });
  const token = res.headers.get("set-auth-token")!;
  await request("PUT", "/v1/me/profile", { displayName: name }, token);
  const socket = connect(url, {
    path: "/socket.io/",
    auth: { token },
    transports: ["websocket"],
    forceNew: true,
  });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", reject);
  });
  return { token, socket };
}

function emit<T>(
  socket: Socket,
  event: string,
  body: unknown,
): Promise<{ ok: boolean; data?: T; error?: string }> {
  return new Promise((resolve) => socket.emit(event, body, resolve));
}

function next<T>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve) => socket.once(event, resolve));
}

beforeAll(async () => {
  timing.countdownMs = 200;
  timing.revealMs = 200;
  await runtime.redis.flushdb();
  await runtime.db.$executeRawUnsafe(
    "TRUNCATE users, recruitment_bodies, exams, exam_papers, subjects, topics, questions, quizzes, live_sessions, outbox_events RESTART IDENTITY CASCADE",
  );
  const db = runtime.db;
  const subject = await db.subject.create({ data: { code: "MATHS", nameEn: "Maths" } });
  const topic = await db.topic.create({
    data: { subjectId: subject.id, slug: "p", nameEn: "P", path: "maths/p", depth: 1 },
  });
  for (let i = 0; i < 3; i++) {
    await db.question.create({
      data: {
        origin: "GENERATED",
        status: "PUBLISHED",
        difficulty: "EASY",
        correctOption: 2,
        contentHash: `live-${i}`,
        translations: {
          create: [
            {
              language: "EN",
              stem: `Q${i}`,
              options: ["a", "b", "c", "d"],
              explanation: "c is right",
            },
          ],
        },
        topics: { create: { topicId: topic.id } },
      },
    });
  }
  ids.topic = topic.id;
  live = createLiveServer(runtime, { tickMs: 50 });
  await new Promise<void>((resolve) => live.http.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(live.http.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const s of sockets) s.disconnect();
  await live.close();
  await runtime.close();
});

describe("live quiz", () => {
  it("refuses a connection without a session", async () => {
    const socket = connect(url, {
      path: "/socket.io/",
      auth: { token: "nope" },
      transports: ["websocket"],
      forceNew: true,
    });
    const error = await new Promise<Error>((resolve) => socket.once("connect_error", resolve));
    expect(error.message).toBe("UNAUTHENTICATED");
    socket.disconnect();
  });

  it("plays a whole game: lobby, questions without the key, scoring by speed, podium, saved results", async () => {
    const host = await player("+919822222221", "Host");
    const guest = await player("+919822222222", "Guest");

    const created = await request<{ sessionId: string; joinCode: string; questionCount: number }>(
      "POST",
      "/v1/live",
      { topicId: ids.topic, questionCount: 3, perQuestionSec: 10 },
      host.token,
      201,
    );
    const preview = await request<{ host: string; status: string }>(
      "GET",
      `/v1/live/${created.joinCode.toLowerCase()}`,
      undefined,
      guest.token,
    );
    expect(preview).toMatchObject({ host: "Host", status: "LOBBY" });

    const hostJoin = await emit<{ phase: string; isHost: boolean }>(host.socket, "live:join", {
      code: created.joinCode,
    });
    expect(hostJoin.data).toMatchObject({ phase: "lobby", isHost: true });
    const lobby = next<{ count: number }>(host.socket, "live:players");
    await emit(guest.socket, "live:join", { code: created.joinCode });
    expect((await lobby).count).toBe(2);

    expect((await emit(guest.socket, "live:start", { sessionId: created.sessionId })).error).toBe(
      "NOT_HOST",
    );
    const firstQuestion = next<{
      index: number;
      question: {
        correctOption: number | null;
        translations: { en: { explanation: string | null } };
      };
    }>(guest.socket, "live:question");
    expect((await emit(host.socket, "live:start", { sessionId: created.sessionId })).ok).toBe(true);

    for (let index = 0; index < 3; index++) {
      const q =
        index === 0
          ? await firstQuestion
          : await next<typeof firstQuestion extends Promise<infer T> ? T : never>(
              guest.socket,
              "live:question",
            );
      expect(q.index).toBe(index);
      expect(q.question.correctOption).toBeNull(); // the key stays on the server
      expect(q.question.translations.en.explanation).toBeNull();
      const reveal = next<{ correctOption: number; optionCounts: number[] }>(
        host.socket,
        "live:reveal",
      );
      const mine = next<{ correct: boolean; points: number }>(guest.socket, "live:you");
      // Host answers right at once; guest answers wrong. Both answered: no waiting for the clock.
      expect(
        (
          await emit<{ accepted: boolean }>(host.socket, "live:answer", {
            sessionId: created.sessionId,
            index,
            option: 2,
          })
        ).data,
      ).toEqual({ accepted: true });
      expect(
        (
          await emit<{ accepted: boolean }>(host.socket, "live:answer", {
            sessionId: created.sessionId,
            index,
            option: 1,
          })
        ).data,
      ).toEqual({ accepted: false }); // one answer only
      await emit(guest.socket, "live:answer", { sessionId: created.sessionId, index, option: 0 });
      const revealed = await reveal;
      expect(revealed.correctOption).toBe(2);
      expect(revealed.optionCounts).toEqual([1, 0, 1, 0]);
      expect(await mine).toMatchObject({ correct: false, points: 0 });
    }

    const podium = await next<{ ranks: Array<{ rank: number; name: string; score: number }> }>(
      guest.socket,
      "live:podium",
    );
    expect(podium.ranks.map((r) => r.name)).toEqual(["Host", "Guest"]);
    expect(podium.ranks[0]!.score).toBeGreaterThan(1400); // 3 × (500 + speed bonus)
    expect(podium.ranks[1]!.score).toBe(0);

    // Saved: the session, ranks, and each player's answers as a LIVE attempt (learning, points).
    // Written just after the podium is shown, one player at a time: wait until it's all there.
    await vi.waitFor(
      async () =>
        expect(
          await runtime.db.attempt.count({ where: { liveSessionId: created.sessionId } }),
        ).toBe(2),
      { timeout: 5000, interval: 50 },
    );
    const session = await runtime.db.liveSession.findUniqueOrThrow({
      where: { id: created.sessionId },
      include: { participants: { orderBy: { finalRank: "asc" } } },
    });
    expect(session.status).toBe("FINISHED");
    expect(session.participants.map((p) => [p.finalRank, p.correctCount])).toEqual([
      [1, 3],
      [2, 0],
    ]);
    const attempts = await runtime.db.attempt.findMany({
      where: { liveSessionId: created.sessionId },
      orderBy: { correctCount: "desc" },
    });
    expect(attempts.map((a) => [a.kind, a.correctCount, a.wrongCount])).toEqual([
      ["LIVE", 3, 0],
      ["LIVE", 0, 3],
    ]);
    expect(await runtime.db.outboxEvent.count({ where: { type: "attempt.submitted" } })).toBe(2);

    // Joining a finished game is refused.
    expect((await emit(guest.socket, "live:join", { code: created.joinCode })).error).toBe(
      "FINISHED",
    );
  });
});
