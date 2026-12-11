import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import type { Mode, SgoConnectorKind, SgoConnectorStatus } from "@/db/schema";
import { now } from "@/lib/clock";
import { decryptField, encryptField } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { AppError, forbidden, invalid, notFound } from "@/lib/errors";
import { newId, newToken } from "@/lib/ids";
import { audit, SYSTEM_ACTOR, type AuditActor, type AuditRequestInfo } from "@/server/audit";
import { assertOrgMember, type User } from "@/server/auth";
import { declineAwardForHandoff, offerAward, type AwardRow } from "@/server/awards";
import { emitEvent } from "@/server/events";
import type { HandoffRow } from "@/server/handoffs";
import { publishRealtime, realtimeChannel } from "@/server/realtime";
import { dispatchToSgoConnector, verifyConnectorCallbackSignature } from "./adapters";

export const CONNECTOR_API_KEY_PURPOSE = "sgo-connector-api-key";
export const CONNECTOR_WEBHOOK_SECRET_PURPOSE = "sgo-connector-webhook-secret";

export type SgoConnectorRow = typeof schema.sgoConnectors.$inferSelect;
export type SgoConnectorRequestRow = typeof schema.sgoConnectorRequests.$inferSelect;

export type SgoConnectorActor =
  | { type: "user"; userId: string; request?: AuditRequestInfo | null }
  | { type: "system"; reason: string };

const createSchema = z.object({
  kind: z.enum(["sft_bridge", "classwallet_bridge", "webhook_bridge", "sandbox_instant"]),
  name: z.string().trim().min(2).max(120),
  endpointUrl: z.string().url().nullable().optional(),
  apiKey: z.string().max(500).nullable().optional(),
  webhookSecret: z.string().min(16).max(500).nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

export type CreateSgoConnectorInput = z.input<typeof createSchema>;

export interface SgoConnectorView {
  id: string;
  sgoOrgId: string;
  mode: Mode;
  kind: SgoConnectorKind;
  name: string;
  status: SgoConnectorStatus;
  endpointUrl: string | null;
  hasApiKey: boolean;
  hasWebhookSecret: boolean;
  callbackUrl: string;
  config: Record<string, unknown>;
  lastSuccessAt: Date | null;
  lastError: string | null;
  createdAt: Date;
}

function toView(row: SgoConnectorRow): SgoConnectorView {
  return {
    id: row.id,
    sgoOrgId: row.sgoOrgId,
    mode: row.mode,
    kind: row.kind,
    name: row.name,
    status: row.status,
    endpointUrl: row.endpointUrl,
    hasApiKey: Boolean(row.apiKeyEnc),
    hasWebhookSecret: Boolean(row.webhookSecretEnc),
    callbackUrl: appUrl(`/api/webhooks/sgo-connector/${row.id}`),
    config: row.config,
    lastSuccessAt: row.lastSuccessAt,
    lastError: row.lastError,
    createdAt: row.createdAt,
  };
}

async function authorizeSgoAdmin(db: DbOrTx, sgoOrgId: string, actor: SgoConnectorActor): Promise<{ auditActor: AuditActor; userId: string | null }> {
  const [org] = await db.select({ type: schema.organizations.type }).from(schema.organizations).where(eq(schema.organizations.id, sgoOrgId)).limit(1);
  if (!org || org.type !== "sgo") throw forbidden();
  if (actor.type === "system") return { auditActor: SYSTEM_ACTOR, userId: null };
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, actor.userId)).limit(1);
  if (!user) throw forbidden();
  await assertOrgMember(user as User, sgoOrgId, "admin", db);
  return { auditActor: { type: "user", id: actor.userId }, userId: actor.userId };
}

/** Creates an external SGO platform connector (returns the generated webhook signing secret once). */
export async function createSgoConnector(
  sgoOrgId: string,
  mode: Mode,
  input: CreateSgoConnectorInput,
  actor: SgoConnectorActor,
): Promise<{ connector: SgoConnectorView; webhookSecret: string }> {
  const parsed = createSchema.safeParse(input);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const i of parsed.error.issues) fields[i.path.join(".") || "input"] ??= i.message;
    throw invalid("Check the SGO connector settings.", { fields });
  }
  const data = parsed.data;
  if (data.kind === "sandbox_instant" && mode === "live") {
    throw invalid("Sandbox instant connector can only be created in test mode.");
  }
  if (data.kind === "webhook_bridge" && !data.endpointUrl) {
    throw invalid("Enter the webhook endpoint URL.", { fields: { endpointUrl: "Required for webhook_bridge." } });
  }

  const db = await getDb();
  const { auditActor, userId } = await authorizeSgoAdmin(db, sgoOrgId, actor);
  const secret = data.webhookSecret ?? `whsec_sgc_${newToken(24)}`;
  const at = now();
  const [row] = await db
    .insert(schema.sgoConnectors)
    .values({
      id: newId("sgoConnector"),
      sgoOrgId,
      mode,
      kind: data.kind,
      name: data.name,
      status: "active",
      endpointUrl: data.endpointUrl ?? null,
      apiKeyEnc: data.apiKey ? encryptField(data.apiKey, CONNECTOR_API_KEY_PURPOSE) : null,
      webhookSecretEnc: encryptField(secret, CONNECTOR_WEBHOOK_SECRET_PURPOSE),
      config: data.config ?? {},
      createdBy: userId,
      createdAt: at,
      updatedAt: at,
    })
    .returning();

  await audit({
    actor: auditActor,
    orgId: sgoOrgId,
    action: "sgo.connector_created",
    target: { type: "sgo_connector", id: row.id },
    metadata: { kind: row.kind, name: row.name, mode },
    request: actor.type === "user" ? (actor.request ?? null) : null,
  });

  return { connector: toView(row), webhookSecret: secret };
}

/** Lists external SGO connectors for an SGO and mode (never returns decrypted secrets). */
export async function listSgoConnectors(sgoOrgId: string, mode: Mode): Promise<SgoConnectorView[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(schema.sgoConnectors)
    .where(and(eq(schema.sgoConnectors.sgoOrgId, sgoOrgId), eq(schema.sgoConnectors.mode, mode)))
    .orderBy(desc(schema.sgoConnectors.createdAt));
  return rows.map(toView);
}

/** Enables or disables an SGO connector. */
export async function setSgoConnectorStatus(
  sgoOrgId: string,
  connectorId: string,
  status: SgoConnectorStatus,
  actor: SgoConnectorActor,
): Promise<SgoConnectorView> {
  const db = await getDb();
  const { auditActor } = await authorizeSgoAdmin(db, sgoOrgId, actor);
  const [updated] = await db
    .update(schema.sgoConnectors)
    .set({ status, updatedAt: now() })
    .where(and(eq(schema.sgoConnectors.id, connectorId), eq(schema.sgoConnectors.sgoOrgId, sgoOrgId)))
    .returning();
  if (!updated) throw notFound("SGO connector");
  await audit({
    actor: auditActor,
    orgId: sgoOrgId,
    action: "sgo.connector_status_updated",
    target: { type: "sgo_connector", id: updated.id },
    metadata: { status },
  });
  return toView(updated);
}

export interface ConnectorDispatchOutcome {
  dispatched: boolean;
  approved: boolean;
  declined: boolean;
  pending: boolean;
  connectorRequestId?: string;
  award?: AwardRow;
  handoff?: HandoffRow;
}

/**
 * Dispatches an eligible handoff to the SGO's active external connector (SFT, ClassWallet, Webhook, or Sandbox Instant).
 * If the external SGO returns a synchronous `approved` decision, issues the award immediately inside a transaction.
 */
export async function dispatchHandoffToActiveConnector(
  handoffId: string,
  opts: { fetch?: typeof fetch } = {},
): Promise<ConnectorDispatchOutcome | null> {
  const db = await getDb();
  const [handoff] = await db.select().from(schema.handoffs).where(eq(schema.handoffs.id, handoffId)).limit(1);
  if (!handoff || handoff.status !== "eligible" || !handoff.sgoOrgId || !handoff.verificationId || !handoff.bookingAmountCents) {
    return null;
  }

  const [connector] = await db
    .select()
    .from(schema.sgoConnectors)
    .where(and(eq(schema.sgoConnectors.sgoOrgId, handoff.sgoOrgId), eq(schema.sgoConnectors.mode, handoff.mode), eq(schema.sgoConnectors.status, "active")))
    .orderBy(desc(schema.sgoConnectors.createdAt))
    .limit(1);
  if (!connector) return null;

  const [business] = await db.select({ displayName: schema.businessProfiles.displayName }).from(schema.businessProfiles).where(eq(schema.businessProfiles.orgId, handoff.businessOrgId)).limit(1);
  const [verification] = await db.select().from(schema.verifications).where(eq(schema.verifications.id, handoff.verificationId)).limit(1);
  if (!verification || verification.status !== "eligible") return null;

  const [evidenceObj] = verification.evidenceJsonObjectId
    ? await db.select({ sha256: schema.objects.sha256 }).from(schema.objects).where(eq(schema.objects.id, verification.evidenceJsonObjectId)).limit(1)
    : [];

  const payload = {
    handoffId: handoff.id,
    sgoOrgId: handoff.sgoOrgId,
    businessName: business?.displayName ?? "Partner Vendor",
    bookingRef: handoff.bookingRef,
    bookingDescription: handoff.bookingDescription,
    bookingAmountCents: handoff.bookingAmountCents,
    expenseCategory: handoff.expenseCategory,
    verificationId: verification.id,
    verificationStatus: "eligible" as const,
    evidenceRecordSha256: evidenceObj?.sha256 ?? null,
    callbackUrl: appUrl(`/api/webhooks/sgo-connector/${connector.id}`),
    mode: handoff.mode,
  };

  const apiKey = connector.apiKeyEnc ? decryptField(connector.apiKeyEnc, CONNECTOR_API_KEY_PURPOSE) : null;
  const webhookSecret = connector.webhookSecretEnc ? decryptField(connector.webhookSecretEnc, CONNECTOR_WEBHOOK_SECRET_PURPOSE) : null;

  const at = now();
  try {
    const decision = await dispatchToSgoConnector(
      {
        connectorId: connector.id,
        kind: connector.kind,
        endpointUrl: connector.endpointUrl,
        apiKey,
        webhookSecret,
        config: connector.config,
        fetch: opts.fetch,
      },
      payload,
    );

    const reqId = newId("connectorCall");
    await db.insert(schema.sgoConnectorRequests).values({
      id: reqId,
      connectorId: connector.id,
      sgoOrgId: handoff.sgoOrgId,
      mode: handoff.mode,
      handoffId: handoff.id,
      verificationId: verification.id,
      externalRequestId: decision.externalRequestId,
      status: decision.status,
      awardAmountCents: decision.awardAmountCents ?? null,
      decisionReason: decision.reason ?? null,
      requestPayload: payload as unknown as Record<string, unknown>,
      responsePayload: decision.raw ?? null,
      decidedAt: decision.status === "pending" ? null : at,
      createdAt: at,
      updatedAt: at,
    });

    await db.update(schema.sgoConnectors).set({ lastSuccessAt: at, lastError: null, updatedAt: at }).where(eq(schema.sgoConnectors.id, connector.id));

    if (decision.status === "approved") {
      const awardAmount = Math.min(decision.awardAmountCents ?? handoff.bookingAmountCents, handoff.bookingAmountCents);
      const offered = await offerAward(
        handoff.sgoOrgId,
        {
          verificationId: verification.id,
          handoffId: handoff.id,
          studentMemberId: verification.studentMemberIds[0] ?? null,
          amountCents: awardAmount,
          paymentMethod: "direct_to_vendor",
          notes: `Approved via external SGO connector (${connector.name}, ref ${decision.externalRequestId})`,
        },
        { type: "sgo_connector", connectorId: connector.id, externalRequestId: decision.externalRequestId, mode: handoff.mode },
      );
      await emitEvent({
        orgId: handoff.sgoOrgId,
        type: "sgo_connector.decided",
        payload: {
          connector_id: connector.id,
          connector_kind: connector.kind,
          handoff_id: handoff.id,
          external_request_id: decision.externalRequestId,
          status: "approved",
          award_id: offered.award.id,
        },
        mode: handoff.mode,
      });
      if (offered.handoff) {
        publishRealtime(realtimeChannel.handoff(offered.handoff.id), "handoff.updated", {
          handoffId: offered.handoff.id,
          status: offered.handoff.status,
          awardId: offered.award.id,
          instantApproved: true,
        });
      }
      return { dispatched: true, approved: true, declined: false, pending: false, connectorRequestId: reqId, award: offered.award, handoff: offered.handoff ?? undefined };
    }

    if (decision.status === "declined") {
      const declinedHandoff = await declineAwardForHandoff(
        handoff.sgoOrgId,
        handoff.id,
        { reason: decision.reason || `Declined via external SGO connector (${connector.name})` },
        { type: "sgo_connector", connectorId: connector.id, externalRequestId: decision.externalRequestId, mode: handoff.mode },
      );
      return { dispatched: true, approved: false, declined: true, pending: false, connectorRequestId: reqId, handoff: declinedHandoff };
    }

    return { dispatched: true, approved: false, declined: false, pending: true, connectorRequestId: reqId };
  } catch (e) {
    const errMsg = e instanceof Error ? e.message : String(e);
    await db
      .update(schema.sgoConnectors)
      .set({ lastError: errMsg.slice(0, 500), updatedAt: now() })
      .where(eq(schema.sgoConnectors.id, connector.id));
    return { dispatched: false, approved: false, declined: false, pending: false };
  }
}

/**
 * Handles an asynchronous signed decision callback from an external SGO platform (SFT / ClassWallet / Webhook).
 * Verifies the HMAC-SHA256 signature BEFORE parsing or updating any state.
 */
export async function handleSgoConnectorCallback(
  connectorId: string,
  rawBody: string,
  headers: { get(name: string): string | null },
): Promise<{ status: "processed" | "ignored"; decision?: "approved" | "declined"; handoffId?: string }> {
  const db = await getDb();
  const [connector] = await db.select().from(schema.sgoConnectors).where(eq(schema.sgoConnectors.id, connectorId)).limit(1);
  if (!connector || connector.status !== "active" || !connector.webhookSecretEnc) {
    throw new AppError("unauthenticated", "Unknown or inactive SGO connector");
  }
  const secret = decryptField(connector.webhookSecretEnc, CONNECTOR_WEBHOOK_SECRET_PURPOSE);
  const parsed = verifyConnectorCallbackSignature(rawBody, headers, secret);

  const [call] = parsed.externalRequestId
    ? await db
        .select()
        .from(schema.sgoConnectorRequests)
        .where(and(eq(schema.sgoConnectorRequests.connectorId, connector.id), eq(schema.sgoConnectorRequests.externalRequestId, parsed.externalRequestId)))
        .limit(1)
    : parsed.handoffId
      ? await db
          .select()
          .from(schema.sgoConnectorRequests)
          .where(and(eq(schema.sgoConnectorRequests.connectorId, connector.id), eq(schema.sgoConnectorRequests.handoffId, parsed.handoffId)))
          .orderBy(desc(schema.sgoConnectorRequests.createdAt))
          .limit(1)
      : [];

  if (!call || !call.handoffId || !call.verificationId) return { status: "ignored" };
  if (call.status !== "pending") return { status: "ignored", handoffId: call.handoffId };

  const [handoff] = await db.select().from(schema.handoffs).where(eq(schema.handoffs.id, call.handoffId)).limit(1);
  if (!handoff || handoff.status !== "eligible" || !handoff.sgoOrgId) return { status: "ignored", handoffId: call.handoffId };

  const at = now();
  await db
    .update(schema.sgoConnectorRequests)
    .set({
      status: parsed.status,
      awardAmountCents: parsed.awardAmountCents ?? null,
      decisionReason: parsed.reason ?? null,
      decidedAt: at,
      updatedAt: at,
    })
    .where(eq(schema.sgoConnectorRequests.id, call.id));

  if (parsed.status === "approved") {
    const amountCents = Math.min(parsed.awardAmountCents ?? handoff.bookingAmountCents ?? 0, handoff.bookingAmountCents ?? parsed.awardAmountCents ?? 0);
    if (amountCents <= 0) return { status: "ignored", handoffId: handoff.id };
    const [verification] = await db.select().from(schema.verifications).where(eq(schema.verifications.id, call.verificationId)).limit(1);
    const offered = await offerAward(
      handoff.sgoOrgId,
      {
        verificationId: call.verificationId,
        handoffId: handoff.id,
        studentMemberId: verification?.studentMemberIds[0] ?? null,
        amountCents,
        paymentMethod: "direct_to_vendor",
        notes: `Async approval via ${connector.name} (ref ${call.externalRequestId ?? call.id})`,
      },
      { type: "sgo_connector", connectorId: connector.id, externalRequestId: call.externalRequestId, mode: handoff.mode },
    );
    await emitEvent({
      orgId: handoff.sgoOrgId,
      type: "sgo_connector.decided",
      payload: {
        connector_id: connector.id,
        handoff_id: handoff.id,
        status: "approved",
        award_id: offered.award.id,
      },
      mode: handoff.mode,
    });
    if (offered.handoff) {
      publishRealtime(realtimeChannel.handoff(offered.handoff.id), "handoff.updated", {
        handoffId: offered.handoff.id,
        status: offered.handoff.status,
        awardId: offered.award.id,
        instantApproved: true,
      });
    }
    return { status: "processed", decision: "approved", handoffId: handoff.id };
  }

  await declineAwardForHandoff(
    handoff.sgoOrgId,
    handoff.id,
    { reason: parsed.reason || `Declined via external SGO callback (${connector.name})` },
    { type: "sgo_connector", connectorId: connector.id, externalRequestId: call.externalRequestId, mode: handoff.mode },
  );
  return { status: "processed", decision: "declined", handoffId: handoff.id };
}
