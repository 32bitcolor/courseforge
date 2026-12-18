import "server-only";
import { cache } from "react";
import type { OrgSettings } from "@/generated/prisma/client";
import { prisma } from "./db";

export type { OrgSettings };

/** Organisation settings (one row; created with defaults on first read). Cached per request. */
export const orgSettings = cache(async (): Promise<OrgSettings> => (await prisma.orgSettings.findUnique({ where: { id: "org" } })) ?? (await prisma.orgSettings.upsert({ where: { id: "org" }, create: { id: "org" }, update: {} })));

export async function updateOrgSettings(patch: Partial<Omit<OrgSettings, "id" | "updatedAt" | "formatPresets" | "roleGroups">> & { formatPresets?: object; roleGroups?: object }) {
  return prisma.orgSettings.upsert({ where: { id: "org" }, create: { id: "org", ...patch }, update: patch });
}
