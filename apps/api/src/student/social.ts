import type { Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import { accessOf } from "../billing/access.ts";
import { proRequired, quizLimitDetail, quizLimitHit, quizUsage } from "../billing/limits.ts";
import type { Redis } from "../redis.ts";
import { periodOf } from "../worker/leaderboards.ts";
import type { StudentApp } from "./context.ts";
import { loadQuestions } from "./questions.ts";
import { levelsFor, pickQuestions, resolveScope, ScopeError } from "./selection.ts";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const code = (length: number) =>
  Array.from({ length }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");

const CHALLENGE_DAYS = 3;
const MAX_GROUPS_PER_STUDENT = 20;

/** Retries a create when the random invite code is already taken. */
async function withFreshCode<T>(length: number, create: (code: string) => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await create(code(length));
    } catch (error) {
      if (tries < 5 && (error as { code?: string }).code === "P2002") continue;
      throw error;
    }
  }
}

/** Names inside a group: members see each other's names unless someone hid themselves completely. */
function memberName(profile: { displayName: string; leaderboardVisibility: string } | null) {
  return profile && profile.leaderboardVisibility !== "HIDDEN" ? profile.displayName : "Aspirant";
}

/** First finished attempt per player on a challenge, best first (more right, then faster). */
async function scoreboard(db: Database, quizId: string, userId: string, total: number) {
  const attempts = await db.attempt.findMany({
    where: { quizId, status: "SUBMITTED" },
    orderBy: [{ submittedAt: "asc" }],
    select: {
      userId: true,
      correctCount: true,
      durationMs: true,
      user: { select: { profile: { select: { displayName: true, leaderboardVisibility: true } } } },
    },
  });
  const first = new Map<string, (typeof attempts)[number]>();
  for (const a of attempts) if (!first.has(a.userId)) first.set(a.userId, a);
  return [...first.values()]
    .sort((a, b) => b.correctCount - a.correctCount || (a.durationMs ?? 0) - (b.durationMs ?? 0))
    .map((a, i) => ({
      rank: i + 1,
      name:
        a.userId === userId
          ? (a.user.profile?.displayName ?? "Aspirant")
          : memberName(a.user.profile),
      isMe: a.userId === userId,
      correct: a.correctCount,
      // Out of the whole challenge, even if an older app sent only the questions reached.
      total,
      durationMs: a.durationMs,
    }));
}

export function registerSocial(app: StudentApp, { db, redis }: { db: Database; redis: Redis }) {
  // ---- Challenges: "beat my score" ------------------------------------------------------------

  app.post("/challenges", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          examPaperId: z.uuid().optional(),
          subjectId: z.uuid().optional(),
          topicId: z.uuid().optional(),
          groupId: z.uuid().optional(),
          questionCount: z.number().int().min(5).max(20).default(10),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const userId = c.get("student").id;
    // Challenges count as quizzes for the Basic plan's limits.
    const { limits } = await accessOf(db, redis, userId, null);
    const usage = await quizUsage(db, userId);
    const hit = quizLimitHit(limits, usage, "create");
    if (hit) return proRequired(c, "QUIZ_LIMIT", quizLimitDetail(limits, usage, hit));
    if (body.data.groupId) {
      const member = await db.groupMember.findUnique({
        where: { groupId_userId: { groupId: body.data.groupId, userId } },
      });
      if (!member) return c.json({ error: "NOT_A_MEMBER" }, 403);
    }
    let scope;
    try {
      scope = await resolveScope(db, body.data);
    } catch (error) {
      if (error instanceof ScopeError)
        return c.json({ error: "INVALID_SCOPE", message: error.message }, 422);
      throw error;
    }
    const picked = await pickQuestions(db, {
      userId,
      scope,
      levels: await levelsFor(db, "MIXED", userId, scope),
      count: body.data.questionCount,
    });
    if (picked.ids.length < 5)
      return c.json({ error: "TOO_FEW_QUESTIONS", message: "not enough questions here yet" }, 422);
    const expiresAt = new Date(Date.now() + CHALLENGE_DAYS * 86_400_000);
    const challenge = await withFreshCode(7, (inviteCode) =>
      db.$transaction(async (tx) => {
        const quiz = await tx.quiz.create({
          data: {
            kind: "CHALLENGE",
            status: "PUBLISHED",
            createdById: userId,
            examPaperId: body.data.examPaperId ?? null,
            subjectId: body.data.subjectId ?? null,
            topicId: body.data.topicId ?? null,
            questionCount: picked.ids.length,
            availableUntil: expiresAt,
            questions: {
              create: picked.ids.map((questionId, position) => ({ questionId, position })),
            },
          },
        });
        return tx.challenge.create({
          data: {
            quizId: quiz.id,
            creatorId: userId,
            groupId: body.data.groupId ?? null,
            inviteCode,
            expiresAt,
          },
        });
      }),
    );
    return c.json(
      {
        inviteCode: challenge.inviteCode,
        expiresAt: challenge.expiresAt,
        questionCount: picked.ids.length,
      },
      201,
    );
  });

  /**
   * A challenge by its code: who set it, the scoreboard, and (until the student has played it
   * and while it is open) its questions.
   */
  app.get("/challenges/:code", async (c) => {
    const userId = c.get("student").id;
    const challenge = await db.challenge.findUnique({
      where: { inviteCode: c.req.param("code").trim().toUpperCase() },
      include: {
        creator: { select: { profile: { select: { displayName: true } } } },
        quiz: {
          include: { questions: { orderBy: { position: "asc" }, select: { questionId: true } } },
        },
      },
    });
    if (!challenge) return c.json({ error: "NOT_FOUND" }, 404);
    const open = challenge.status === "OPEN" && challenge.expiresAt > new Date();
    const board = await scoreboard(db, challenge.quizId, userId, challenge.quiz.questionCount);
    const played = board.some((row) => row.isMe);
    const isMine = challenge.creatorId === userId;
    // Playing someone else's challenge counts toward the Basic plan's quizzes a week.
    let limited: ReturnType<typeof quizLimitDetail> | null = null;
    if (open && !played && !isMine) {
      const { limits } = await accessOf(db, redis, userId, null);
      const usage = await quizUsage(db, userId);
      const hit = quizLimitHit(limits, usage, "join");
      if (hit) limited = quizLimitDetail(limits, usage, hit);
    }
    return c.json({
      inviteCode: challenge.inviteCode,
      quizId: challenge.quizId,
      examPaperId: challenge.quiz.examPaperId,
      creator: challenge.creator.profile?.displayName ?? "Aspirant",
      isMine,
      limited,
      expiresAt: challenge.expiresAt,
      open,
      played,
      questionCount: challenge.quiz.questionCount,
      board,
      // Questions come only to someone who can still play: one go each, while it is open.
      questions:
        open && !played && !limited
          ? await loadQuestions(
              db,
              challenge.quiz.questions.map((q) => q.questionId),
              userId,
            )
          : null,
    });
  });

  app.get("/challenges", async (c) => {
    const userId = c.get("student").id;
    const mine = await db.challenge.findMany({
      where: { OR: [{ creatorId: userId }, { quiz: { attempts: { some: { userId } } } }] },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: {
        creator: { select: { profile: { select: { displayName: true } } } },
        quiz: { select: { questionCount: true, _count: { select: { attempts: true } } } },
      },
    });
    return c.json(
      mine.map((ch) => ({
        inviteCode: ch.inviteCode,
        creator: ch.creator.profile?.displayName ?? "Aspirant",
        isMine: ch.creatorId === userId,
        expiresAt: ch.expiresAt,
        open: ch.status === "OPEN" && ch.expiresAt > new Date(),
        questionCount: ch.quiz.questionCount,
        players: ch.quiz._count.attempts,
      })),
    );
  });

  // ---- Groups ---------------------------------------------------------------------------------

  const needsAccount = (isAnonymous: boolean) =>
    isAnonymous
      ? { error: "SIGN_IN_REQUIRED", message: "sign in with your phone number to use groups" }
      : null;

  app.post("/groups", async (c) => {
    const body = await readBody(c, z.object({ name: z.string().trim().min(2).max(40) }).strict());
    if (!body.ok) return body.response;
    const student = c.get("student");
    const refusal = needsAccount(student.isAnonymous);
    if (refusal) return c.json(refusal, 403);
    if ((await db.groupMember.count({ where: { userId: student.id } })) >= MAX_GROUPS_PER_STUDENT) {
      return c.json({ error: "TOO_MANY_GROUPS" }, 422);
    }
    const group = await withFreshCode(8, (inviteCode) =>
      db.group.create({
        data: {
          name: body.data.name,
          ownerId: student.id,
          inviteCode,
          members: { create: { userId: student.id, role: "OWNER" } },
        },
      }),
    );
    return c.json({ id: group.id, name: group.name, inviteCode: group.inviteCode }, 201);
  });

  app.post("/groups/join", async (c) => {
    const body = await readBody(c, z.object({ code: z.string().trim().min(6).max(12) }).strict());
    if (!body.ok) return body.response;
    const student = c.get("student");
    const refusal = needsAccount(student.isAnonymous);
    if (refusal) return c.json(refusal, 403);
    const group = await db.group.findUnique({
      where: { inviteCode: body.data.code.toUpperCase() },
      include: { _count: { select: { members: true } } },
    });
    if (!group) return c.json({ error: "NOT_FOUND" }, 404);
    const already = await db.groupMember.findUnique({
      where: { groupId_userId: { groupId: group.id, userId: student.id } },
    });
    if (!already) {
      if (group._count.members >= group.maxMembers) return c.json({ error: "FULL" }, 422);
      if (
        (await db.groupMember.count({ where: { userId: student.id } })) >= MAX_GROUPS_PER_STUDENT
      ) {
        return c.json({ error: "TOO_MANY_GROUPS" }, 422);
      }
      await db.groupMember.create({ data: { groupId: group.id, userId: student.id } });
    }
    return c.json({ id: group.id, name: group.name });
  });

  app.get("/groups", async (c) => {
    const userId = c.get("student").id;
    const memberships = await db.groupMember.findMany({
      where: { userId },
      orderBy: { joinedAt: "desc" },
      include: { group: { include: { _count: { select: { members: true } } } } },
    });
    return c.json(
      memberships.map((m) => ({
        id: m.group.id,
        name: m.group.name,
        role: m.role,
        members: m.group._count.members,
      })),
    );
  });

  /** A group: members, this week's standings among them, and the invite code. */
  app.get("/groups/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const userId = c.get("student").id;
    const me = await db.groupMember.findUnique({
      where: { groupId_userId: { groupId: id.data, userId } },
    });
    if (!me) return c.json({ error: "NOT_FOUND" }, 404);
    const group = await db.group.findUniqueOrThrow({
      where: { id: id.data },
      include: {
        members: {
          include: {
            user: {
              select: {
                profile: {
                  select: {
                    displayName: true,
                    leaderboardVisibility: true,
                    district: { select: { nameEn: true, nameAs: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    const { start, end } = periodOf("WEEKLY", new Date());
    const points = await db.attempt.groupBy({
      by: ["userId"],
      where: {
        userId: { in: group.members.map((m) => m.userId) },
        submittedAt: { gte: start, lt: end },
      },
      _sum: { points: true },
    });
    const pointsOf = new Map(points.map((p) => [p.userId, p._sum.points ?? 0]));
    const members = group.members
      .map((m) => ({
        userId: m.userId,
        name:
          m.userId === userId
            ? (m.user.profile?.displayName ?? "Aspirant")
            : memberName(m.user.profile),
        district: m.user.profile?.district ?? null,
        role: m.role,
        isMe: m.userId === userId,
        weekPoints: pointsOf.get(m.userId) ?? 0,
      }))
      .sort((a, b) => b.weekPoints - a.weekPoints || a.name.localeCompare(b.name))
      .map((m, i) => ({ rank: i + 1, ...m }));
    return c.json({
      id: group.id,
      name: group.name,
      inviteCode: group.inviteCode,
      role: me.role,
      members,
      weekStart: start,
    });
  });

  /** Leaving; an owner who leaves hands the group to the longest-standing member (or it ends). */
  app.post("/groups/:id/leave", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) return c.json({ error: "NOT_FOUND" }, 404);
    const userId = c.get("student").id;
    const me = await db.groupMember.findUnique({
      where: { groupId_userId: { groupId: id.data, userId } },
    });
    if (!me) return c.json({ error: "NOT_FOUND" }, 404);
    await db.$transaction(async (tx) => {
      await tx.groupMember.delete({ where: { groupId_userId: { groupId: id.data, userId } } });
      if (me.role !== "OWNER") return;
      const next = await tx.groupMember.findFirst({
        where: { groupId: id.data },
        orderBy: { joinedAt: "asc" },
      });
      if (!next) {
        await tx.group.delete({ where: { id: id.data } });
        return;
      }
      await tx.groupMember.update({
        where: { groupId_userId: { groupId: id.data, userId: next.userId } },
        data: { role: "OWNER" },
      });
      await tx.group.update({ where: { id: id.data }, data: { ownerId: next.userId } });
    });
    return c.json({ ok: true });
  });

  /** The owner removes someone. */
  app.delete("/groups/:id/members/:userId", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    const target = z.uuid().safeParse(c.req.param("userId"));
    if (!id.success || !target.success) return c.json({ error: "NOT_FOUND" }, 404);
    const me = await db.groupMember.findUnique({
      where: { groupId_userId: { groupId: id.data, userId: c.get("student").id } },
    });
    if (me?.role !== "OWNER" || target.data === me.userId)
      return c.json({ error: "FORBIDDEN" }, 403);
    await db.groupMember.deleteMany({ where: { groupId: id.data, userId: target.data } });
    return c.json({ ok: true });
  });
}
