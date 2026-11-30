import { apiRoute, listEnvelope, operation } from "@/server/api";
import { listRequestsForApi } from "@/server/requests";

export const dynamic = "force-dynamic";

/** GET /api/v1/requests — the purchase requests families sent to the key's organization, newest sent first. */
export const GET = apiRoute({
  ...operation("listRequests"),
  handler: async (ctx) => {
    const page = await listRequestsForApi(ctx.org.id, { mode: ctx.mode, status: ctx.query.status ?? null, vendorId: ctx.query.vendor_id ?? null, limit: ctx.query.limit, cursor: ctx.query.starting_after ?? null });
    return { body: listEnvelope(page.items, page.nextCursor) };
  },
});
