import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";
import { env } from "../config/env.js";
import { CHILD_MODELS, TENANT_MODELS, currentOrgId } from "./tenant.js";

const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });

/** Unscoped client: only for platform-wide work (super admin, dispatch across organizations, public token lookups). */
export const prismaBase = new PrismaClient({ adapter });

const WHERE_OPS = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy", "update", "updateMany", "updateManyAndReturn", "delete", "deleteMany", "upsert"]);
const CREATE_OPS = new Set(["create", "createMany", "createManyAndReturn"]);

function addOrg(data: unknown, orgId: string): unknown {
  if (Array.isArray(data)) return data.map((d) => addOrg(d, orgId));
  if (data && typeof data === "object") {
    const d = data as Record<string, unknown>;
    if (d.organizationId === undefined) return { ...d, organizationId: orgId };
  }
  return data;
}

/**
 * Tenant-scoped client used everywhere else: queries on organization tables only ever see the current
 * organization's rows, and new rows are stamped with it.
 */
export const prisma = prismaBase.$extends({
  name: "tenant",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const a = (args ?? {}) as Record<string, any>;
        if (TENANT_MODELS.has(model)) {
          const orgId = currentOrgId();
          if (WHERE_OPS.has(operation)) a.where = { ...(a.where ?? {}), organizationId: orgId };
          if (CREATE_OPS.has(operation)) a.data = addOrg(a.data, orgId);
          if (operation === "upsert") a.create = addOrg(a.create, orgId);
          return query(a);
        }
        const rel = CHILD_MODELS[model];
        if (rel && WHERE_OPS.has(operation) && operation !== "upsert") {
          a.where = { ...(a.where ?? {}), [rel]: { organizationId: currentOrgId() } };
        }
        return query(a);
      },
    },
  },
});

export type DB = typeof prisma;
export * from "../generated/prisma/client.js";
