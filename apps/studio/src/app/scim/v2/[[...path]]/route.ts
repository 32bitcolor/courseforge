import { prisma } from "@/lib/db";
import {
  ScimError, createGroup, createUser, deleteGroup, deleteUser, getGroup, getUser, groupResource, groupWhere, listResponse, parseFilter, patchGroup, patchUser,
  replaceGroup, replaceUser, resourceTypes, schemas, scimAuthorized, scimError, scimJson, serviceProviderConfig, userResource, userWhere,
} from "@/lib/scim";

// SCIM 2.0 endpoint: /scim/v2/{Users,Groups}[/id], ServiceProviderConfig, ResourceTypes, Schemas (lib/scim.ts).
type Ctx = { params: Promise<{ path?: string[] }> };

async function handle(req: Request, ctx: Ctx): Promise<Response> {
  if (!(await scimAuthorized(req.headers.get("authorization")))) return scimError(new ScimError(401, "Send the SCIM token from Admin → Single sign-on as a Bearer token."));
  const [kind, id, ...rest] = (await ctx.params).path ?? [];
  const method = req.method;
  const url = new URL(req.url);
  const body = ["POST", "PUT", "PATCH"].includes(method) ? ((await req.json().catch(() => null)) as Record<string, unknown> | null) : null;
  if (["POST", "PUT", "PATCH"].includes(method) && !body) throw new ScimError(400, "The request body must be JSON.", "invalidSyntax");
  if (rest.length) throw new ScimError(404, "Not found.");

  if (kind === "ServiceProviderConfig" && method === "GET") return scimJson(serviceProviderConfig());
  if (kind === "ResourceTypes" && method === "GET") return scimJson(id ? (resourceTypes().find((r) => r.id === id) ?? null) : listResponse(resourceTypes(), 2, 1));
  if (kind === "Schemas" && method === "GET") return scimJson(id ? (schemas().find((s) => s.id === id) ?? null) : listResponse(schemas(), 2, 1));

  const startIndex = Math.max(1, Number(url.searchParams.get("startIndex")) || 1);
  const count = Math.min(200, Math.max(0, Number(url.searchParams.get("count") ?? 100) || 0));
  const noMembers = /\bmembers\b/i.test(url.searchParams.get("excludedAttributes") ?? "");

  if (kind === "Users") {
    if (!id && method === "GET") {
      const where = userWhere(parseFilter(url.searchParams.get("filter")));
      const [total, rows] = await Promise.all([prisma.user.count({ where }), prisma.user.findMany({ where, orderBy: { createdAt: "asc" }, skip: startIndex - 1, take: count, include: { scimGroups: { select: { id: true, displayName: true } } } })]);
      return scimJson(listResponse(rows.map(userResource), total, startIndex));
    }
    if (!id && method === "POST") {
      const { user, created } = await createUser(body!);
      return scimJson(userResource(user), created ? 201 : 200, { location: userResource(user).meta.location });
    }
    if (id && method === "GET") return scimJson(userResource(await getUser(id)));
    if (id && method === "PUT") return scimJson(userResource(await replaceUser(id, body!)));
    if (id && method === "PATCH") return scimJson(userResource(await patchUser(id, body!)));
    if (id && method === "DELETE") return await deleteUser(id), scimJson(null, 204);
  }
  if (kind === "Groups") {
    if (!id && method === "GET") {
      const where = groupWhere(parseFilter(url.searchParams.get("filter")));
      const [total, rows] = await Promise.all([prisma.scimGroup.count({ where }), prisma.scimGroup.findMany({ where, orderBy: { createdAt: "asc" }, skip: startIndex - 1, take: count, include: { members: { select: { id: true, email: true } } } })]);
      return scimJson(listResponse(rows.map((g) => groupResource(g, !noMembers)), total, startIndex));
    }
    if (!id && method === "POST") {
      const g = await createGroup(body!);
      return scimJson(groupResource(g), 201, { location: groupResource(g).meta.location });
    }
    if (id && method === "GET") return scimJson(groupResource(await getGroup(id), !noMembers));
    if (id && method === "PUT") return scimJson(groupResource(await replaceGroup(id, body!)));
    if (id && method === "PATCH") return scimJson(groupResource(await patchGroup(id, body!)));
    if (id && method === "DELETE") return await deleteGroup(id), scimJson(null, 204);
  }
  throw new ScimError(kind && ["Users", "Groups", "ServiceProviderConfig", "ResourceTypes", "Schemas"].includes(kind) ? 405 : 404, kind ? `${method} isn't supported here.` : "Not found.");
}

const wrapped = async (req: Request, ctx: Ctx) => {
  try {
    return await handle(req, ctx);
  } catch (e) {
    if (e instanceof ScimError) return scimError(e);
    console.error("scim", e);
    return scimError(new ScimError(500, "Something went wrong on the CourseForge side."));
  }
};
export { wrapped as GET, wrapped as POST, wrapped as PUT, wrapped as PATCH, wrapped as DELETE };
