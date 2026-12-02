import { appEvents, safeListener } from "../lib/events.js";
import { usageLogRepository } from "../repositories/usage-log.repository.js";
import { ADMIN_EVENTS } from "../services/rbac.service.js";

// The audit trail for RBAC. If a role change causes a data leak, we must know WHO did it and WHEN.
// The UsageLog table already takes free metadata, so we use it. A bigger system would have
// its own audit table that nobody can change (append-only) and a retention rule.

appEvents.on(
  ADMIN_EVENTS.ROLE_ASSIGNED,
  safeListener<{ targetUserId: string; roleName: string; assignedBy: string }>("audit-role-assigned", async (data) => {
    await usageLogRepository.create({
      userId: data.assignedBy,
      action: "role_assigned",
      metadata: { targetUserId: data.targetUserId, roleName: data.roleName, at: new Date().toISOString() },
    });
  }),
);

appEvents.on(
  ADMIN_EVENTS.ROLE_REVOKED,
  safeListener<{ targetUserId: string; roleName: string; revokedBy: string }>("audit-role-revoked", async (data) => {
    await usageLogRepository.create({
      userId: data.revokedBy,
      action: "role_revoked",
      metadata: { targetUserId: data.targetUserId, roleName: data.roleName, at: new Date().toISOString() },
    });
  }),
);
