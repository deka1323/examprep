import type { Database } from "@examprep/db";
import { z } from "zod";

import { readBody } from "../admin/http.ts";
import { accessOf } from "../billing/access.ts";
import { proRequired, quizLimitDetail, quizLimitHit, quizUsage } from "../billing/limits.ts";
import { createLive, findByCode, LiveError } from "../live/engine.ts";
import type { Redis } from "../redis.ts";
import type { StudentApp } from "./context.ts";

/** Hosting a live quiz (REST); playing it happens on the realtime service (Socket.IO). */
export function registerLive(app: StudentApp, { db, redis }: { db: Database; redis: Redis }) {
  app.post("/live", async (c) => {
    const body = await readBody(
      c,
      z
        .object({
          examPaperId: z.uuid().optional(),
          subjectId: z.uuid().optional(),
          topicId: z.uuid().optional(),
          questionCount: z.number().int().min(3).max(20).default(10),
          perQuestionSec: z.number().int().min(10).max(60).default(20),
        })
        .strict(),
    );
    if (!body.ok) return body.response;
    const hostId = c.get("student").id;
    const { limits } = await accessOf(db, redis, hostId, null);
    const usage = await quizUsage(db, hostId);
    const hit = quizLimitHit(limits, usage, "create");
    if (hit) return proRequired(c, "QUIZ_LIMIT", quizLimitDetail(limits, usage, hit));
    try {
      return c.json(await createLive(db, redis, { hostId, ...body.data }), 201);
    } catch (error) {
      if (error instanceof LiveError)
        return c.json({ error: error.code, message: error.message }, 422);
      throw error;
    }
  });

  /** What the join screen shows before joining: who hosts it and how many are in. */
  app.get("/live/:code", async (c) => {
    const session = await findByCode(db, c.req.param("code"));
    if (!session) return c.json({ error: "NOT_FOUND" }, 404);
    return c.json({
      sessionId: session.id,
      joinCode: session.joinCode,
      status: session.status,
      host: session.host.profile?.displayName ?? "Aspirant",
      players: session._count.participants,
      maxPlayers: session.maxPlayers,
      perQuestionSec: session.perQuestionSec,
    });
  });
}
