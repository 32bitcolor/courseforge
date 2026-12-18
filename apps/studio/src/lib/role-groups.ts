import "server-only";
import type { OrgSettings, Role } from "@/generated/prisma/client";
import { prisma } from "./db";

/** Group names per role, as an owner set them in Admin → Single sign-on (case-insensitive). */
export type RoleGroups = { OWNER?: string[]; EDITOR?: string[]; VIEWER?: string[] };

const RANK: Role[] = ["OWNER", "EDITOR", "VIEWER"];

export function roleGroups(org: Pick<OrgSettings, "roleGroups">): RoleGroups {
  const raw = (org.roleGroups ?? {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : []);
  return { OWNER: list(raw.OWNER), EDITOR: list(raw.EDITOR), VIEWER: list(raw.VIEWER) };
}

export const hasRoleGroups = (g: RoleGroups) => RANK.some((r) => (g[r]?.length ?? 0) > 0);

/** The highest role any of these groups maps to, or null when none of them is mapped (the role is then left alone). */
export function roleForGroups(groups: string[], map: RoleGroups): Role | null {
  const have = new Set(groups.map((g) => g.trim().toLowerCase()));
  for (const role of RANK) if ((map[role] ?? []).some((g) => have.has(g.toLowerCase()))) return role;
  return null;
}

/**
 * Apply a role that came from the identity provider. Never takes the owner role from the last active owner,
 * so a mapping mistake can't lock everyone out of Admin. Returns the role the member ends up with.
 */
export async function applyProvidedRole(userId: string, role: Role | null): Promise<Role | null> {
  if (!role) return null;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!u || u.role === role) return u?.role ?? null;
  if (u.role === "OWNER") {
    const owners = await prisma.user.count({ where: { role: "OWNER", disabledAt: null, id: { not: userId } } });
    if (owners === 0) return u.role;
  }
  await prisma.user.update({ where: { id: userId }, data: { role } });
  return role;
}
