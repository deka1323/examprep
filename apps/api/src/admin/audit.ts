import type { Prisma } from "@examprep/db";

type Writer = {
  auditLog: { create(args: { data: Prisma.AuditLogCreateInput }): Promise<unknown> };
};

/** Records a staff action. Call inside the same transaction as the change. */
export function audit(
  db: Writer,
  entry: {
    actorId: string;
    action: string;
    entity: string;
    entityId?: string;
    before?: unknown;
    after?: unknown;
  },
) {
  return db.auditLog.create({
    data: {
      actorId: entry.actorId,
      actorType: "staff",
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      before: (entry.before ?? undefined) as Prisma.InputJsonValue | undefined,
      after: (entry.after ?? undefined) as Prisma.InputJsonValue | undefined,
    },
  });
}
