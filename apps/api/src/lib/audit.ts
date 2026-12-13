import { prisma } from "./db.js";
import { logger } from "./logger.js";

export async function audit(entry: {
  userId?: string | null;
  actor?: "user" | "system" | "ai";
  action: string;
  entityType?: string;
  entityId?: string;
  details?: unknown;
  ip?: string;
}): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: entry.userId ?? null,
        actor: entry.actor ?? (entry.userId ? "user" : "system"),
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        details: (entry.details ?? undefined) as object | undefined,
        ip: entry.ip,
      },
    });
  } catch (err) {
    logger.error({ err, action: entry.action }, "audit log write failed");
  }
}
