import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb, schema } from "@/db/client";
import { assertHouseholdAccess, assertOrgMember, getCurrentUser } from "@/server/auth";
import { createSseResponse, realtimeChannel } from "@/server/realtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Session-authenticated Server-Sent Events stream for a verification.
 * Accessible only to the household's owner/linked adult or the SGO's staff members (fail-closed).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: { code: "unauthorized", message: "Sign in required" } }, { status: 401 });
  }
  const { id } = await params;
  const db = await getDb();
  const [v] = await db
    .select({
      id: schema.verifications.id,
      orgId: schema.verifications.orgId,
      householdId: schema.verifications.householdId,
      status: schema.verifications.status,
      stage: schema.verifications.stage,
      evidencePdfObjectId: schema.verifications.evidencePdfObjectId,
      evidenceJsonObjectId: schema.verifications.evidenceJsonObjectId,
    })
    .from(schema.verifications)
    .where(eq(schema.verifications.id, id))
    .limit(1);

  if (!v) {
    return NextResponse.json({ error: { code: "not_found", message: "Verification not found" } }, { status: 404 });
  }

  let authorized = false;
  if (v.householdId) {
    try {
      await assertHouseholdAccess(user, v.householdId, db);
      authorized = true;
    } catch {
      // Not household member; check SGO staff next.
    }
  }
  if (!authorized) {
    try {
      await assertOrgMember(user, v.orgId, "viewer", db);
      authorized = true;
    } catch {
      authorized = false;
    }
  }
  if (!authorized) {
    return NextResponse.json({ error: { code: "not_found", message: "Verification not found" } }, { status: 404 });
  }

  return createSseResponse({
    channels: [realtimeChannel.verification(v.id)],
    initial: {
      event: "verification.snapshot",
      data: {
        verificationId: v.id,
        status: v.status,
        stage: v.stage,
        evidenceReady: Boolean(v.evidencePdfObjectId && v.evidenceJsonObjectId),
      },
    },
    signal: request.signal,
  });
}
