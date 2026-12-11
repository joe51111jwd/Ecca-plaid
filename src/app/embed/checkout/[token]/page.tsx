import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { hashToken } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { isAllowedOrigin } from "@/server/businesses";
import { getHandoffView, HANDOFF_PAGE_PATH, isWellFormedHandoffToken } from "@/server/handoffs";
import { configuredRailProviderId, RAIL_PROVIDER_INFO } from "@/server/rails";
import { selectBestSgo } from "@/server/routing";
import { InstantCheckoutModal } from "@/features/checkout-modal/InstantCheckoutModal";

export const metadata: Metadata = { title: "Scholarship Checkout", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function EmbedCheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ parent_origin?: string }>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  if (!isWellFormedHandoffToken(token)) notFound();

  const view = await getHandoffView(token);
  if (!view) notFound();

  const db = await getDb();
  const [handoff] = await db.select().from(schema.handoffs).where(eq(schema.handoffs.tokenHash, hashToken(token))).limit(1);
  if (!handoff) notFound();

  const [bizProfile] = await db
    .select()
    .from(schema.businessProfiles)
    .where(eq(schema.businessProfiles.orgId, handoff.businessOrgId))
    .limit(1);

  const rawParentOrigin = typeof sp.parent_origin === "string" ? sp.parent_origin.trim() : null;
  const verifiedParentOrigin =
    rawParentOrigin && bizProfile && isAllowedOrigin(bizProfile, rawParentOrigin) ? rawParentOrigin : null;

  const railId = configuredRailProviderId(handoff.mode);
  const railName = RAIL_PROVIDER_INFO[railId]?.displayName ?? "Payroll Verification";

  const routed = await selectBestSgo({
    businessOrgId: handoff.businessOrgId,
    amountCents: handoff.bookingAmountCents ?? undefined,
    mode: handoff.mode,
  });

  const awardRow = handoff.awardId
    ? (await db.select({ amountCents: schema.awards.amountCents }).from(schema.awards).where(eq(schema.awards.id, handoff.awardId)).limit(1))[0]
    : null;

  return (
    <main className="min-h-screen bg-surface">
      <InstantCheckoutModal
        token={token}
        handoffId={view.id}
        mode={view.mode}
        businessName={view.business.displayName}
        bookingDescription={view.booking.description}
        bookingAmountCents={handoff.bookingAmountCents}
        sgoName={view.sgo?.name ?? routed.selected?.displayName ?? null}
        initialStatus={view.status}
        initialAwardCents={awardRow?.amountCents ?? null}
        parentOrigin={verifiedParentOrigin}
        fullHandoffUrl={appUrl(`${HANDOFF_PAGE_PATH}/${token}`)}
        configuredRailName={railName}
        instantCapable={routed.instantEligible}
        defaultEmail={handoff.familyEmail}
        defaultStudentFirst={handoff.studentFirstName}
        defaultStudentLast={handoff.studentLastName}
      />
    </main>
  );
}
