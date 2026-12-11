import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { appUrl } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { demoEnabled } from "@/features/handoff/policy";
import {
  businessSystemActor,
  createBusiness,
  getBusinessProfile,
  listPartnershipsForBusiness,
  requestPartnership,
  respondToPartnership,
  updateBusinessProfile,
} from "@/server/businesses";
import { createGivingCircle, getPublicGivingCircle } from "@/server/circles";
import { getOrgBySlug, slugify } from "@/server/orgs";
import { getAutoApprovalPolicy, upsertAutoApprovalPolicy } from "@/server/routing";
import { createSgo, systemActor, updateSgoProfile } from "@/server/sgos";

export const DEMO_EDTECH = Object.freeze({
  name: "NovaMath AI Tutor (demo)",
  billingEmail: "billing@novamath-demo.example",
  ownerEmail: "founder@novamath-demo.example",
  brandColor: "#0f4c81",
  sgoName: "Demo: Lone Star Scholarship Fund (sandbox)",
  sgoOwnerEmail: "director@lonestar-fund.passport.test",
  circleSlug: "austin-stem-circle",
});

export interface DemoEdtechContext {
  orgId: string;
  displayName: string;
  publishableKey: string;
  sgoOrgId: string;
  sgoName: string;
}

const REASON = "demo edtech instant checkout setup (synthetic data)";

async function findOrgId(name: string, type: "business" | "sgo"): Promise<string | null> {
  const org = await getOrgBySlug(slugify(name));
  return org && org.type === type ? org.id : null;
}

/** Looks up the seeded NovaMath EdTech demo partner and its active partner SGO, or null if not yet set up. */
export async function getDemoEdtech(): Promise<DemoEdtechContext | null> {
  const db = await getDb();
  let [biz] = await db
    .select({
      orgId: schema.organizations.id,
      displayName: schema.businessProfiles.displayName,
      publishableKey: schema.businessProfiles.publishableKey,
    })
    .from(schema.organizations)
    .innerJoin(schema.businessProfiles, eq(schema.businessProfiles.orgId, schema.organizations.id))
    .where(eq(schema.organizations.name, DEMO_EDTECH.name))
    .limit(1);

  if (!biz) {
    [biz] = await db
      .select({
        orgId: schema.organizations.id,
        displayName: schema.businessProfiles.displayName,
        publishableKey: schema.businessProfiles.publishableKey,
      })
      .from(schema.organizations)
      .innerJoin(schema.businessProfiles, eq(schema.businessProfiles.orgId, schema.organizations.id))
      .where(eq(schema.organizations.slug, "novamath-demo"))
      .limit(1);
  }

  if (!biz) return null;

  const active = (await listPartnershipsForBusiness(biz.orgId, { status: "active" }))[0];
  if (!active) return null;

  return {
    orgId: biz.orgId,
    displayName: biz.displayName,
    publishableKey: biz.publishableKey,
    sgoOrgId: active.sgo.orgId,
    sgoName: active.sgo.displayName,
  };
}

/**
 * Idempotently sets up the synthetic NovaMath AI Tutor EdTech demo, partner SGO with standing auto-approval
 * enabled in test mode, active partnership, and community giving circle. Disabled in production.
 */
export async function ensureDemoEdtech(): Promise<DemoEdtechContext> {
  if (!demoEnabled()) {
    throw new AppError("not_available", "The EdTech demo setup is not available in production.");
  }

  const bizActor = businessSystemActor(REASON);
  const sgoActor = systemActor(REASON);
  const origin = new URL(appUrl("/")).origin;

  let businessOrgId = await findOrgId(DEMO_EDTECH.name, "business");
  if (!businessOrgId) {
    businessOrgId = (
      await createBusiness(
        {
          name: DEMO_EDTECH.name,
          vendorType: "tutoring",
          website: "https://novamath.example.com",
          billingEmail: DEMO_EDTECH.billingEmail,
          ownerEmail: DEMO_EDTECH.ownerEmail,
        },
        bizActor,
      )
    ).org.id;
  }

  const { profile } = await getBusinessProfile(businessOrgId);
  const allowedOrigins = [...new Set([...profile.allowedOrigins, origin, "http://localhost:3000", "http://localhost:3210"])];
  await updateBusinessProfile(
    businessOrgId,
    { allowedOrigins, brandColor: DEMO_EDTECH.brandColor, holdWindowHours: 72 },
    bizActor,
  );
  const db = await getDb();
  await db
    .update(schema.businessProfiles)
    .set({ monthlyPlatformFeeCents: 50_000, successFeeBps: 1000, successFeeFlatCents: 0 })
    .where(eq(schema.businessProfiles.orgId, businessOrgId));

  let sgoOrgId = await findOrgId(DEMO_EDTECH.sgoName, "sgo");
  if (!sgoOrgId) {
    sgoOrgId = (await createSgo({ name: DEMO_EDTECH.sgoName, ownerEmail: DEMO_EDTECH.sgoOwnerEmail }, sgoActor)).org.id;
  }
  await updateSgoProfile(sgoOrgId, { acceptsHandoffs: true, displayName: DEMO_EDTECH.sgoName }, sgoActor);

  const existingPartnership = (await listPartnershipsForBusiness(businessOrgId)).find((p) => p.sgo.orgId === sgoOrgId);
  if (!existingPartnership || existingPartnership.partnership.status !== "active") {
    const p =
      existingPartnership && existingPartnership.partnership.status === "pending"
        ? existingPartnership.partnership
        : await requestPartnership({ businessOrgId, sgoOrgId }, bizActor);
    await respondToPartnership(sgoOrgId, p.id, "active", bizActor);
  }

  const existingPolicy = await getAutoApprovalPolicy(sgoOrgId, "test");
  if (!existingPolicy.enabled) {
    await upsertAutoApprovalPolicy(
      sgoOrgId,
      "test",
      {
        enabled: true,
        budgetCapCents: 5_000_000,
        maxAwardCents: 100_000,
        maxPerStudentYearCents: 500_000,
        allowedVendorTypes: ["tutoring"],
        allowedCategories: ["academic_tutoring", "computer_technology"],
        requirePreApprovedVendor: true,
        requireUnambiguousEligible: true,
        autoIssueDisbursement: false,
        defaultPaymentMethod: "direct_to_vendor",
        authorizationNote: "SYNTHETIC: Standing auto-approval pool for eligible tutoring & EdTech checkouts up to $1,000.",
      },
      { type: "system", reason: REASON },
    );
  }

  const existingCircle = await getPublicGivingCircle(DEMO_EDTECH.circleSlug);
  if (!existingCircle) {
    await createGivingCircle(
      sgoOrgId,
      "test",
      {
        slug: DEMO_EDTECH.circleSlug,
        name: "Austin K-12 STEM Giving Circle",
        beneficiaryName: "Austin Student STEM & Tutoring Community",
        beneficiaryKind: "youth_program",
        description:
          "Community donors pooling IRC §25F contributions into Lone Star Scholarship Fund's segregated scholarship account to support K-12 STEM tutoring and learning technology.",
        goalCents: 1_700_000,
      },
      { type: "system", reason: REASON },
    );
  }

  const ready = await getDemoEdtech();
  if (!ready) throw new AppError("internal", "Could not initialize the EdTech checkout demo.");
  return ready;
}
