import type { Role } from "../generated/prisma/enums.js";

export type Permission =
  | "dashboard:view"
  | "content:edit"
  | "content:approve"
  | "content:publish"
  | "publishing:stop"
  | "settings:edit"
  | "integrations:manage"
  | "providers:manage"
  | "users:manage"
  | "competitors:edit"
  | "admissions:approve"
  | "media:upload"
  | "audit:view";

const ALL: Permission[] = [
  "dashboard:view", "content:edit", "content:approve", "content:publish", "publishing:stop", "settings:edit",
  "integrations:manage", "providers:manage", "users:manage", "competitors:edit", "admissions:approve", "media:upload", "audit:view",
];

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  OWNER: ALL,
  ADMIN: ALL,
  EDITOR: ["dashboard:view", "content:edit", "media:upload", "competitors:edit", "publishing:stop"],
  VIEWER: ["dashboard:view"],
};

export function can(role: Role, perm: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(perm);
}

/** Admins cannot create or modify OWNER accounts; only owners can. */
export function canAssignRole(actor: Role, target: Role): boolean {
  if (actor === "OWNER") return true;
  if (actor === "ADMIN") return target !== "OWNER";
  return false;
}
