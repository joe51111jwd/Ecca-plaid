import { toErrorBody } from "@/lib/errors";
import { handleRailWebhook } from "@/server/rails";

const MAX_BODY_BYTES = 128_000;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function readBodyCapped(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Pinwheel payroll webhook endpoint: verifies X-Pinwheel-Signature + X-Timestamp (HMAC-SHA256) before parsing. */
export async function POST(request: Request): Promise<Response> {
  const tooLarge = () => json({ error: { code: "bad_request", message: "Request body too large" } }, 413);
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) return tooLarge();
  try {
    const rawBody = await readBodyCapped(request, MAX_BODY_BYTES);
    if (rawBody === null) return tooLarge();
    const result = await handleRailWebhook("pinwheel", rawBody, request.headers);
    return json({ received: true, status: result.status });
  } catch (e) {
    const { status, body } = toErrorBody(e);
    if (status >= 500) console.error("[rails] Pinwheel webhook could not be processed", e);
    return json(body, status);
  }
}
