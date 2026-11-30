import { exportPaymentsCsv } from "@/server/disbursements";
import { serviceActor } from "@/features/requests/server/operations";
import { requireSgoActor } from "@/features/sgo/server/context";
import { downloadErrorResponse, fileResponse } from "@/features/sgo/server/downloads";

export const dynamic = "force-dynamic";

/**
 * GET /sgo/requests/payments/export?from=YYYY-MM-DD&to=YYYY-MM-DD: the auditor's CSV of payments and returns by
 * payment route, for the signed-in staff member's organization and mode. The service validates the period, guards
 * against spreadsheet formula injection and audits the export.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  try {
    const { actor } = await requireSgoActor();
    const out = await exportPaymentsCsv(actor.orgId, { from: url.searchParams.get("from") ?? "", to: url.searchParams.get("to") ?? "" }, serviceActor(actor));
    return fileResponse({ bytes: Buffer.from(out.csv, "utf8"), contentType: "text/csv; charset=utf-8", filename: out.filename, disposition: "attachment" });
  } catch (e) {
    return downloadErrorResponse(e);
  }
}
