import type { Database } from "@examprep/db";
import type { Queue } from "bullmq";

/**
 * The transactional outbox relay: events written in the same transaction as the change they
 * describe are handed to BullMQ, then marked published. If handing over fails, the rows stay
 * unpublished and the next run tries again; a duplicate hand-over is harmless (the job id is
 * the event id, and handlers are idempotent).
 */
export async function relayOutbox(db: Database, events: Queue, batch = 200): Promise<number> {
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{ id: bigint; type: string; aggregate_id: string; payload: unknown }>
    >`
      SELECT id, type, aggregate_id, payload FROM outbox_events
       WHERE published_at IS NULL
       ORDER BY id
       LIMIT ${batch}
       FOR UPDATE SKIP LOCKED`;
    if (rows.length === 0) return 0;
    await events.addBulk(
      rows.map((row) => ({
        name: row.type,
        data: { eventId: String(row.id), aggregateId: row.aggregate_id, payload: row.payload },
        opts: {
          jobId: `event-${row.id}`,
          attempts: 8,
          backoff: { type: "exponential", delay: 5_000 },
          removeOnComplete: { age: 24 * 60 * 60 },
          removeOnFail: { age: 14 * 24 * 60 * 60 },
        },
      })),
    );
    await tx.$executeRaw`
      UPDATE outbox_events SET published_at = now()
       WHERE id = ANY(${rows.map((r) => r.id)}::bigint[])`;
    return rows.length;
  });
}

/** Published events are kept a week for investigation, then deleted. */
export async function pruneOutbox(db: Database): Promise<number> {
  return db.$executeRaw`
    DELETE FROM outbox_events WHERE published_at < now() - interval '7 days'`;
}
