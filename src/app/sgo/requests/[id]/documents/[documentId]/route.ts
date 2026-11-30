import { getRequestDocument } from "@/server/requests";
import { serviceActor } from "@/features/requests/server/operations";
import { requireSgoActor } from "@/features/sgo/server/context";
import { downloadErrorResponse } from "@/features/sgo/server/downloads";

export const dynamic = "force-dynamic";

/** Content types the browser may render inline in the viewer; anything else downloads. */
const INLINE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"]);

/**
 * GET /sgo/requests/{id}/documents/{documentId}: one file of a purchase request (the family's invoice or receipt, or
 * the organization's proof of payment) for the inline viewer. Scoped to the signed-in staff member's organization and
 * mode; every open is audited by the service as "request_document.read". Another organization's file answers 404.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; documentId: string }> }): Promise<Response> {
  const { id, documentId } = await params;
  try {
    const { actor } = await requireSgoActor();
    const upstream = await getRequestDocument(actor.orgId, id, documentId, serviceActor(actor), { disposition: "inline" });
    const contentType = upstream.headers.get("Content-Type") ?? "application/octet-stream";
    const inline = INLINE_TYPES.has(contentType);
    const headers = new Headers(upstream.headers);
    if (!inline) {
      headers.set("Content-Type", "application/octet-stream");
      headers.set("Content-Disposition", (headers.get("Content-Disposition") ?? "attachment").replace(/^inline/, "attachment"));
    }
    // Uploaded files are untrusted: never let one run script on the app's origin. Browsers refuse to show a PDF in a
    // sandboxed document, so PDFs rely on the browser's own viewer isolation and nosniff.
    if (contentType !== "application/pdf") headers.set("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (e) {
    return downloadErrorResponse(e);
  }
}
