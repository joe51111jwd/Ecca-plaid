import { toErrorBody } from "@/lib/errors";
import { handleSgoConnectorCallback } from "@/server/sgo-connectors";

const MAX_BODY_BYTES = 128_000;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Inbound callback endpoint for external SGO platform connectors (SFT, ClassWallet, Webhook Bridge).
 * Verifies X-Passport-Signature (HMAC-SHA256) against the connector's encrypted secret BEFORE parsing.
 */
export async function POST(request: Request, { params }: { params: Promise<{ connectorId: string }> }): Promise<Response> {
  try {
    const { connectorId } = await params;
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return json({ error: { code: "bad_request", message: "Request body too large" } }, 413);
    }
    const result = await handleSgoConnectorCallback(connectorId, rawBody, request.headers);
    return json({ received: true, ...result });
  } catch (e) {
    const { status, body } = toErrorBody(e);
    return json(body, status);
  }
}
