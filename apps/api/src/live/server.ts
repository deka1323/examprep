import { createServer, type Server as HttpServer } from "node:http";

import { createAdapter } from "@socket.io/redis-adapter";
import { Server, type Socket } from "socket.io";
import { z } from "zod";

import { accessOf } from "../billing/access.ts";
import { quizLimitHit, quizUsage } from "../billing/limits.ts";
import type { Runtime } from "../main.ts";
import {
  advanceDue,
  answerLive,
  joinLive,
  LiveError,
  snapshot,
  startLive,
  type Emitter,
} from "./engine.ts";

const gameRoom = (id: string) => `live:${id}`;
const playerRoom = (id: string, userId: string) => `live:${id}:${userId}`;

const joinBody = z.object({ code: z.string().trim().min(4).max(12) });
const startBody = z.object({ sessionId: z.uuid() });
const answerBody = z.object({
  sessionId: z.uuid(),
  index: z.number().int().min(0),
  option: z.number().int().min(0).max(5),
});

type Ack = (
  response: { ok: true; data?: unknown } | { ok: false; error: string; message?: string },
) => void;

/**
 * The realtime service for live quizzes: Socket.IO on its own port, rooms per game and per
 * player, the Redis adapter so several instances share rooms, and a loop that moves due games
 * on. Players connect with their normal session token (handshake `auth.token`).
 */
export function createLiveServer(
  runtime: Runtime,
  options: { corsOrigin?: string[]; tickMs?: number } = {},
) {
  const { db, redis, auth, logger } = runtime;
  const http: HttpServer = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" }).end('{"status":"ok"}');
      return;
    }
    res.writeHead(404).end();
  });
  const pub = redis.duplicate();
  const sub = redis.duplicate();
  const io = new Server(http, {
    path: "/socket.io/",
    adapter: createAdapter(pub, sub, { key: "examprep:sio" }),
    cors: options.corsOrigin ? { origin: options.corsOrigin } : undefined,
    // Phones on bad networks: notice dead connections in about half a minute.
    pingInterval: 15_000,
    pingTimeout: 15_000,
    maxHttpBufferSize: 32 * 1024,
  });

  const emit: Emitter = {
    toGame: (id, event, payload) => io.to(gameRoom(id)).emit(event, payload),
    toPlayer: (id, userId, event, payload) => io.to(playerRoom(id, userId)).emit(event, payload),
  };

  io.use(async (socket, next) => {
    const token = (socket.handshake.auth as { token?: unknown }).token;
    if (typeof token !== "string") return next(new Error("UNAUTHENTICATED"));
    const session = await auth.api
      .getSession({ headers: new Headers({ Authorization: `Bearer ${token}` }) })
      .catch(() => null);
    const user = session?.user as { id: string; kind?: string; banned?: boolean } | undefined;
    if (!user || user.kind !== "STUDENT" || user.banned) return next(new Error("UNAUTHENTICATED"));
    socket.data.userId = user.id;
    next();
  });

  function handler<T>(schema: z.ZodType<T>, run: (socket: Socket, body: T) => Promise<unknown>) {
    return (socket: Socket) => async (raw: unknown, ack?: Ack) => {
      const reply: Ack = typeof ack === "function" ? ack : () => undefined;
      const body = schema.safeParse(raw);
      if (!body.success) return reply({ ok: false, error: "VALIDATION" });
      try {
        reply({ ok: true, data: await run(socket, body.data) });
      } catch (error) {
        if (error instanceof LiveError)
          return reply({ ok: false, error: error.code, message: error.message });
        logger.error({ err: error }, "live handler failed");
        reply({ ok: false, error: "INTERNAL" });
      }
    };
  }

  const onJoin = handler(joinBody, async (socket, body) => {
    const userId = socket.data.userId as string;
    const state = await joinLive(db, redis, emit, {
      code: body.code,
      userId,
      // Basic students take part in a limited number of quizzes a week.
      mayJoin: async () => {
        const { limits } = await accessOf(db, redis, userId, null);
        return quizLimitHit(limits, await quizUsage(db, userId), "join") === null;
      },
    });
    await socket.join([gameRoom(state.sessionId), playerRoom(state.sessionId, userId)]);
    return state;
  });
  const onStart = handler(startBody, async (socket, body) => {
    await startLive(db, redis, emit, { sessionId: body.sessionId, userId: socket.data.userId });
  });
  const onAnswer = handler(answerBody, async (socket, body) =>
    answerLive(redis, emit, { ...body, userId: socket.data.userId }),
  );
  const onSync = handler(startBody, async (socket, body) =>
    snapshot(redis, body.sessionId, socket.data.userId),
  );

  io.on("connection", (socket) => {
    socket.on("live:join", onJoin(socket));
    socket.on("live:start", onStart(socket));
    socket.on("live:answer", onAnswer(socket));
    socket.on("live:sync", onSync(socket));
  });

  // Every instance looks for due games; a Redis lock makes sure only one moves each.
  const timer = setInterval(() => {
    advanceDue(db, redis, emit, new Date(), (error, sessionId) =>
      logger.error({ err: error, sessionId }, "live step failed; it will be tried again"),
    ).catch((error: unknown) => logger.error({ err: error }, "live tick failed"));
  }, options.tickMs ?? 250);

  async function close() {
    clearInterval(timer);
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await Promise.allSettled([pub.quit(), sub.quit()]);
  }

  return { http, io, emit, close };
}
