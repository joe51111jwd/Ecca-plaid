import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db/client";
import { env } from "@/lib/env";
import { AppError, toErrorBody } from "@/lib/errors";
import { syncDisbursement, verifyApPayoutWebhook } from "@/server/disbursements";

const MAX_BODY_BYTES = 128_000;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Inbound webhook for embedded AP Payout Partner settlement, card capture, cancellation, and return events.
 * Verifies X-Disbursement-Signature (HMAC-SHA256) on the raw body BEFORE parsing or touching the database.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const secret = env().AP_PAYOUT_WEBHOOK_SECRET;
    if (!secret) throw new AppError("not_available", "AP_PAYOUT_WEBHOOK_SECRET is not configured");
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return json({ error: { code: "bad_request", message: "Request body too large" } }, 413);
    }
    const event = verifyApPayoutWebhook(rawBody, request.headers, secret);
    const db = await getDb();
    const [row] = event.disbursementId
      ? await db.select({ id: schema.disbursements.id }).from(schema.disbursements).where(eq(schema.disbursements.id, event.disbursementId)).limit(1)
      : await db.select({ id: schema.disbursements.id }).from(schema.disbursements).where(eq(schema.disbursements.providerRef, event.providerRef)).limit(1);
    if (!row) return json({ received: true, status: "ignored" });
    await syncDisbursement(row.id);
    return json({ received: true, status: "processed", disbursementId: row.id });
  } catch (e) {
    const { status, body } = toErrorBody(e);
    return json(body, status);
  }
}
