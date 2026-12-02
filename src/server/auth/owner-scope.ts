import "server-only";
import { resolveScope, type Permission } from "./permissions";
import { teamEmployeeIds } from "./scope";
import { ForbiddenError } from "@/server/errors";
import type { Actor } from "./session";

/**
 * Which employees' records (by owner / assignee) the actor may see under `permission`:
 * null = everyone ("all"), otherwise the list of employee ids ("self" = themselves, "team" = them and their reports).
 */
export async function ownerIds(actor: Actor, permission: Permission): Promise<string[] | null> {
  const scope = resolveScope(actor.grants, permission);
  if (!scope) throw new ForbiddenError();
  if (scope === "all") return null;
  if (!actor.employeeId) return [];
  if (scope === "team" || scope === "department") return teamEmployeeIds(actor.employeeId);
  return [actor.employeeId];
}

/** Throws unless the record's owner is within the actor's scope (or the actor created it). */
export async function assertOwner(actor: Actor, permission: Permission, ownerEmployeeId: string | null, createdById?: string) {
  const ids = await ownerIds(actor, permission);
  if (ids === null) return;
  if (createdById && createdById === actor.userId) return;
  if (!ownerEmployeeId || !ids.includes(ownerEmployeeId)) throw new ForbiddenError("This record belongs to someone else.");
}
