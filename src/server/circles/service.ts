import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db/client";
import type { GivingCircleBeneficiaryKind, GivingCircleStatus, Mode } from "@/db/schema";
import { now } from "@/lib/clock";
import { conflict, forbidden, invalid, notFound } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { audit, SYSTEM_ACTOR, type AuditActor, type AuditRequestInfo } from "@/server/audit";
import { assertOrgMember, type User } from "@/server/auth";

export type GivingCircleRow = typeof schema.givingCircles.$inferSelect;

export const GIVING_CIRCLE_NON_EARMARK_NOTICE =
  "Contributions made through a giving circle go directly to the scholarship granting organization's segregated IRC §25F account. Donors may not earmark a contribution for any named student; the SGO retains full legal discretion over scholarship awards under proposed federal rules (REG-117199-25, not final).";

export type CircleActor =
  | { type: "user"; userId: string; request?: AuditRequestInfo | null }
  | { type: "system"; reason: string };

const createSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(64)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, digits, and hyphens only."),
  name: z.string().trim().min(3).max(120),
  beneficiaryName: z.string().trim().min(2).max(120),
  beneficiaryKind: z.enum(["school_community", "youth_program", "alumni_cohort", "general_fund"]).default("youth_program"),
  description: z.string().trim().max(1500).nullable().optional(),
  goalCents: z.number().int().positive().max(1_000_000_000).nullable().optional(),
});

export type CreateGivingCircleInput = z.input<typeof createSchema>;

export interface GivingCirclePublicView {
  id: string;
  slug: string;
  name: string;
  beneficiaryName: string;
  beneficiaryKind: GivingCircleBeneficiaryKind;
  description: string | null;
  goalCents: number | null;
  status: GivingCircleStatus;
  mode: Mode;
  sgo: {
    id: string;
    slug: string;
    displayName: string;
    state: string;
    logoUrl: string | null;
  };
  stats: {
    raisedCents: number;
    giftCount: number;
  };
  nonEarmarkNotice: string;
}

async function circleStats(circleId: string, mode: Mode): Promise<{ raisedCents: number; giftCount: number }> {
  const db = await getDb();
  const [row] = await db
    .select({
      raised: sql<number>`coalesce(sum(${schema.donations.designatedAmountCents}), 0)::bigint`,
      count: sql<number>`count(*)::int`,
    })
    .from(schema.donations)
    .where(and(eq(schema.donations.givingCircleId, circleId), eq(schema.donations.mode, mode), eq(schema.donations.status, "succeeded")));
  return { raisedCents: Number(row?.raised ?? 0), giftCount: Number(row?.count ?? 0) };
}

/** Creates a community giving circle owned by an SGO (admin/owner or seed system actor). */
export async function createGivingCircle(
  sgoOrgId: string,
  mode: Mode,
  input: CreateGivingCircleInput,
  actor: CircleActor,
): Promise<GivingCircleRow> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const i of parsed.error.issues) fields[i.path.join(".") || "input"] ??= i.message;
    throw invalid("Check the giving circle details.", { fields });
  }
  const data = parsed.data;
  const db = await getDb();

  const [org] = await db.select({ type: schema.organizations.type }).from(schema.organizations).where(eq(schema.organizations.id, sgoOrgId)).limit(1);
  if (!org || org.type !== "sgo") throw forbidden();

  let auditActor: AuditActor = SYSTEM_ACTOR;
  let createdBy: string | null = null;
  if (actor.type === "user") {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, actor.userId)).limit(1);
    if (!user) throw forbidden();
    await assertOrgMember(user as User, sgoOrgId, "admin", db);
    auditActor = { type: "user", id: actor.userId };
    createdBy = actor.userId;
  }

  const [dup] = await db.select({ id: schema.givingCircles.id }).from(schema.givingCircles).where(eq(schema.givingCircles.slug, data.slug)).limit(1);
  if (dup) throw conflict("A giving circle with that URL slug already exists.", { fields: { slug: "Already taken." } });

  const at = now();
  const [row] = await db
    .insert(schema.givingCircles)
    .values({
      id: newId("givingCircle"),
      sgoOrgId,
      mode,
      slug: data.slug,
      name: data.name,
      beneficiaryName: data.beneficiaryName,
      beneficiaryKind: data.beneficiaryKind,
      description: data.description || null,
      goalCents: data.goalCents ?? null,
      status: "active",
      createdBy,
      createdAt: at,
      updatedAt: at,
    })
    .returning();

  await audit({
    actor: auditActor,
    orgId: sgoOrgId,
    action: "giving_circle.created",
    target: { type: "giving_circle", id: row.id },
    metadata: { slug: row.slug, beneficiaryName: row.beneficiaryName, mode },
    request: actor.type === "user" ? (actor.request ?? null) : null,
  });

  return row;
}

/** Public directory of active giving circles. */
export async function listPublicGivingCircles(opts: { mode?: Mode; sgoOrgId?: string } = {}): Promise<GivingCirclePublicView[]> {
  const db = await getDb();
  const rows = await db
    .select({
      circle: schema.givingCircles,
      orgSlug: schema.organizations.slug,
      sgoName: schema.sgoProfiles.displayName,
      sgoState: schema.sgoProfiles.state,
      sgoLogo: schema.sgoProfiles.logoUrl,
    })
    .from(schema.givingCircles)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.givingCircles.sgoOrgId))
    .innerJoin(schema.sgoProfiles, eq(schema.sgoProfiles.orgId, schema.givingCircles.sgoOrgId))
    .where(
      and(
        eq(schema.givingCircles.status, "active"),
        eq(schema.organizations.status, "active"),
        opts.mode ? eq(schema.givingCircles.mode, opts.mode) : undefined,
        opts.sgoOrgId ? eq(schema.givingCircles.sgoOrgId, opts.sgoOrgId) : undefined,
      ),
    )
    .orderBy(desc(schema.givingCircles.createdAt));

  const out: GivingCirclePublicView[] = [];
  for (const r of rows) {
    out.push({
      id: r.circle.id,
      slug: r.circle.slug,
      name: r.circle.name,
      beneficiaryName: r.circle.beneficiaryName,
      beneficiaryKind: r.circle.beneficiaryKind,
      description: r.circle.description,
      goalCents: r.circle.goalCents,
      status: r.circle.status,
      mode: r.circle.mode,
      sgo: {
        id: r.circle.sgoOrgId,
        slug: r.orgSlug,
        displayName: r.sgoName,
        state: r.sgoState,
        logoUrl: r.sgoLogo,
      },
      stats: await circleStats(r.circle.id, r.circle.mode),
      nonEarmarkNotice: GIVING_CIRCLE_NON_EARMARK_NOTICE,
    });
  }
  return out;
}

/** Public view of one giving circle by URL slug. */
export async function getPublicGivingCircle(slug: string): Promise<GivingCirclePublicView | null> {
  const clean = slug.trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(clean)) return null;
  const db = await getDb();
  const [r] = await db
    .select({
      circle: schema.givingCircles,
      orgSlug: schema.organizations.slug,
      sgoName: schema.sgoProfiles.displayName,
      sgoState: schema.sgoProfiles.state,
      sgoLogo: schema.sgoProfiles.logoUrl,
    })
    .from(schema.givingCircles)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.givingCircles.sgoOrgId))
    .innerJoin(schema.sgoProfiles, eq(schema.sgoProfiles.orgId, schema.givingCircles.sgoOrgId))
    .where(and(eq(schema.givingCircles.slug, clean), eq(schema.organizations.status, "active")))
    .limit(1);

  if (!r || r.circle.status === "archived") return null;
  return {
    id: r.circle.id,
    slug: r.circle.slug,
    name: r.circle.name,
    beneficiaryName: r.circle.beneficiaryName,
    beneficiaryKind: r.circle.beneficiaryKind,
    description: r.circle.description,
    goalCents: r.circle.goalCents,
    status: r.circle.status,
    mode: r.circle.mode,
    sgo: {
      id: r.circle.sgoOrgId,
      slug: r.orgSlug,
      displayName: r.sgoName,
      state: r.sgoState,
      logoUrl: r.sgoLogo,
    },
    stats: await circleStats(r.circle.id, r.circle.mode),
    nonEarmarkNotice: GIVING_CIRCLE_NON_EARMARK_NOTICE,
  };
}

/** Lists all circles managed by an SGO in a given mode. */
export async function listSgoGivingCircles(sgoOrgId: string, mode: Mode): Promise<GivingCircleRow[]> {
  const db = await getDb();
  return db
    .select()
    .from(schema.givingCircles)
    .where(and(eq(schema.givingCircles.sgoOrgId, sgoOrgId), eq(schema.givingCircles.mode, mode)))
    .orderBy(desc(schema.givingCircles.createdAt));
}

export async function updateGivingCircleStatus(
  sgoOrgId: string,
  circleId: string,
  status: GivingCircleStatus,
  actor: CircleActor,
): Promise<GivingCircleRow> {
  const db = await getDb();
  let auditActor: AuditActor = SYSTEM_ACTOR;
  if (actor.type === "user") {
    const [user] = await db.select().from(schema.users).where(eq(schema.users.id, actor.userId)).limit(1);
    if (!user) throw forbidden();
    await assertOrgMember(user as User, sgoOrgId, "admin", db);
    auditActor = { type: "user", id: actor.userId };
  }
  const [updated] = await db
    .update(schema.givingCircles)
    .set({ status, updatedAt: now() })
    .where(and(eq(schema.givingCircles.id, circleId), eq(schema.givingCircles.sgoOrgId, sgoOrgId)))
    .returning();
  if (!updated) throw notFound("Giving circle");
  await audit({
    actor: auditActor,
    orgId: sgoOrgId,
    action: "giving_circle.status_updated",
    target: { type: "giving_circle", id: updated.id },
    metadata: { status },
  });
  return updated;
}
