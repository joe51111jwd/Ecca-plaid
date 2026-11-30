import { apiRoute, operation } from "@/server/api";
import { getRequestForApi } from "@/server/requests";

export const dynamic = "force-dynamic";

/** GET /api/v1/requests/{id} — one purchase request; audited read. */
export const GET = apiRoute({
  ...operation("getRequest"),
  handler: async (ctx) => ({ body: await getRequestForApi(ctx.org.id, ctx.params.id, { mode: ctx.mode, reader: { type: "api_key", id: ctx.apiKey.id, request: ctx.actor.request } }) }),
});
