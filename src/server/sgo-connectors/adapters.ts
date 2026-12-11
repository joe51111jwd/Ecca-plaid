import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { AppError, badRequest } from "@/lib/errors";
import { newToken } from "@/lib/ids";
import type {
  SgoConnectorCallbackPayload,
  SgoConnectorDecisionResponse,
  SgoConnectorDispatchConfig,
  SgoConnectorDispatchPayload,
} from "./types";

/** Signs an outbound JSON body with HMAC-SHA256 (`sha256=<hex>`). */
export function signConnectorPayload(rawBody: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
}

/** Constant-time HMAC-SHA256 verification for inbound SGO connector callbacks. Throws `unauthenticated` on mismatch. */
export function verifyConnectorCallbackSignature(
  rawBody: string,
  headers: { get(name: string): string | null },
  secret: string,
): SgoConnectorCallbackPayload {
  const sig = headers.get("x-passport-signature") ?? headers.get("X-Passport-Signature");
  if (!sig) throw new AppError("unauthenticated", "Missing X-Passport-Signature header");
  const provided = sig.startsWith("sha256=") ? sig.slice(7) : sig;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  if (provided.length !== expected.length || !timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(expected, "utf8"))) {
    throw new AppError("unauthenticated", "Invalid SGO connector callback signature");
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    throw badRequest("Malformed SGO connector callback JSON");
  }
  const status = parsed.status === "approved" || parsed.status === "declined" ? parsed.status : null;
  if (!status) throw badRequest("Callback status must be 'approved' or 'declined'");
  const awardAmountCents =
    typeof parsed.award_amount_cents === "number" && Number.isSafeInteger(parsed.award_amount_cents)
      ? parsed.award_amount_cents
      : typeof parsed.awardAmountCents === "number" && Number.isSafeInteger(parsed.awardAmountCents)
        ? parsed.awardAmountCents
        : null;
  return {
    externalRequestId:
      typeof parsed.external_request_id === "string"
        ? parsed.external_request_id
        : typeof parsed.externalRequestId === "string"
          ? parsed.externalRequestId
          : null,
    handoffId: typeof parsed.handoff_id === "string" ? parsed.handoff_id : typeof parsed.handoffId === "string" ? parsed.handoffId : null,
    status,
    awardAmountCents,
    reason: typeof parsed.reason === "string" ? parsed.reason : null,
  };
}

function resolveEndpoint(cfg: SgoConnectorDispatchConfig): { url: string; apiKey: string | null } {
  const e = env();
  if (cfg.kind === "sft_bridge") {
    const base = (cfg.endpointUrl || e.SFT_API_BASE_URL || "").replace(/\/$/, "");
    if (!base) throw new AppError("not_available", "SFT bridge endpoint URL is not configured");
    return { url: `${base}/v1/scholarships/verify-and-approve`, apiKey: cfg.apiKey || e.SFT_API_KEY || null };
  }
  if (cfg.kind === "classwallet_bridge") {
    const base = (cfg.endpointUrl || e.CLASSWALLET_API_BASE_URL || "").replace(/\/$/, "");
    if (!base) throw new AppError("not_available", "ClassWallet bridge endpoint URL is not configured");
    return { url: `${base}/v1/awards/request`, apiKey: cfg.apiKey || e.CLASSWALLET_API_KEY || null };
  }
  if (!cfg.endpointUrl) throw new AppError("not_available", "Webhook bridge endpoint URL is not configured");
  return { url: cfg.endpointUrl, apiKey: cfg.apiKey };
}

/**
 * Dispatches a verified eligibility & booking packet to an external SGO platform connector.
 * Supports:
 *  - `sandbox_instant`: instant test-mode simulator (strictly refused in live mode).
 *  - `sft_bridge`: Students First Technologies / Alpha SGO REST bridge.
 *  - `classwallet_bridge`: ClassWallet REST bridge.
 *  - `webhook_bridge`: generic signed JSON webhook bridge.
 */
export async function dispatchToSgoConnector(
  cfg: SgoConnectorDispatchConfig,
  payload: SgoConnectorDispatchPayload,
): Promise<SgoConnectorDecisionResponse> {
  if (cfg.kind === "sandbox_instant") {
    if (payload.mode !== "test") {
      throw new AppError("forbidden", "Sandbox instant SGO connector cannot approve live requests.");
    }
    const maxAwardCents =
      typeof cfg.config.maxAwardCents === "number" && Number.isSafeInteger(cfg.config.maxAwardCents)
        ? cfg.config.maxAwardCents
        : 250_000;
    if (payload.bookingAmountCents > maxAwardCents) {
      return {
        status: "pending",
        externalRequestId: `sbx_sft_${newToken(10)}`,
        reason: "exceeds_connector_instant_limit",
        raw: { simulated: true, queuedForManualReview: true },
      };
    }
    return {
      status: "approved",
      externalRequestId: `sbx_sft_${newToken(10)}`,
      awardAmountCents: payload.bookingAmountCents,
      reason: "Approved instantaneously by sandbox external SGO bridge",
      raw: { simulated: true, platform: "sandbox_instant" },
    };
  }

  const { url, apiKey } = resolveEndpoint(cfg);
  const fetchImpl = cfg.fetch ?? globalThis.fetch;
  const bodyObj =
    cfg.kind === "sft_bridge"
      ? {
          protocol: "passport.sft.v1",
          handoff_id: payload.handoffId,
          sgo_org_id: payload.sgoOrgId,
          vendor_name: payload.businessName,
          booking_ref: payload.bookingRef,
          description: payload.bookingDescription,
          expense_category: payload.expenseCategory,
          requested_amount_cents: payload.bookingAmountCents,
          verification_id: payload.verificationId,
          evidence_record_sha256: payload.evidenceRecordSha256,
          callback_url: payload.callbackUrl,
          mode: payload.mode,
        }
      : cfg.kind === "classwallet_bridge"
        ? {
            protocol: "passport.classwallet.v1",
            reference_id: payload.handoffId,
            merchant_name: payload.businessName,
            category: payload.expenseCategory ?? "academic_tutoring",
            amount_cents: payload.bookingAmountCents,
            verification_id: payload.verificationId,
            evidence_sha256: payload.evidenceRecordSha256,
            callback_url: payload.callbackUrl,
          }
        : {
            event: "passport.decision_requested",
            handoff_id: payload.handoffId,
            sgo_org_id: payload.sgoOrgId,
            business_name: payload.businessName,
            booking_ref: payload.bookingRef,
            booking_description: payload.bookingDescription,
            booking_amount_cents: payload.bookingAmountCents,
            expense_category: payload.expenseCategory,
            verification_id: payload.verificationId,
            evidence_record_sha256: payload.evidenceRecordSha256,
            callback_url: payload.callbackUrl,
            mode: payload.mode,
          };

  const rawBody = JSON.stringify(bodyObj);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "Idempotency-Key": `sgc:${cfg.connectorId}:${payload.handoffId}`,
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (cfg.webhookSecret) headers["X-Passport-Signature"] = signConnectorPayload(rawBody, cfg.webhookSecret);

  const res = await fetchImpl(url, { method: "POST", headers, body: rawBody });
  const text = await res.text();
  if (!res.ok) {
    throw new AppError("not_available", `External SGO connector ${cfg.kind} returned HTTP ${res.status}`, { status: res.status });
  }
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  const externalRequestId =
    typeof json.external_request_id === "string"
      ? json.external_request_id
      : typeof json.id === "string"
        ? json.id
        : `ext_${newToken(10)}`;
  const rawStatus = String(json.status ?? "pending").toLowerCase();
  const status: SgoConnectorDecisionResponse["status"] =
    rawStatus === "approved" ? "approved" : rawStatus === "declined" || rawStatus === "denied" ? "declined" : "pending";
  const awardAmountCents =
    typeof json.award_amount_cents === "number" && Number.isSafeInteger(json.award_amount_cents)
      ? json.award_amount_cents
      : typeof json.awardAmountCents === "number" && Number.isSafeInteger(json.awardAmountCents)
        ? json.awardAmountCents
        : payload.bookingAmountCents;

  return {
    status,
    externalRequestId,
    awardAmountCents: status === "approved" ? awardAmountCents : null,
    reason: typeof json.reason === "string" ? json.reason : null,
    raw: json,
  };
}
