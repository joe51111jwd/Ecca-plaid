import { getDb } from "@/db/client";
import { isAppError } from "@/lib/errors";
import { latestPayLink, listRequestDisbursements, sgoRequestCounts, type DisbursementView, type SgoRequestCounts } from "@/server/disbursements";
import { getRequestDetail, listRequests, paymentPartnerAvailability, type RequestDetail, type RequestQueuePage } from "@/server/requests";
import { getSetting, type SettingValue } from "@/server/settings";
import { getSgoRequestPolicy, type SgoRequestPolicy } from "@/server/sgos";
import { loadTeam, teamNames } from "@/features/sgo/server/queries";
import type { SgoActor } from "@/features/sgo/types";
import type { QueueTab } from "../labels";
import { serviceActor } from "./operations";

/**
 * Composite reads for the request screens. Every call passes the actor's own organization and mode; the services
 * check membership, tenancy and mode, and audit the reads they must.
 */

/** Rows per page on the request queue. */
export const REQUEST_PAGE_SIZE = 25;

export async function loadQueue(actor: SgoActor, tab: QueueTab, cursor: string | null): Promise<RequestQueuePage> {
  const params = { queue: tab, limit: REQUEST_PAGE_SIZE } as const;
  try {
    return await listRequests(actor.orgId, { ...params, before: cursor }, serviceActor(actor));
  } catch (e) {
    // A stale or foreign cursor falls back to the first page instead of an error screen.
    if (cursor && isAppError(e) && e.code === "bad_request") return listRequests(actor.orgId, params, serviceActor(actor));
    throw e;
  }
}

export interface RequestScreen {
  detail: RequestDetail;
  disbursements: DisbursementView[];
  /** The latest payment link of each vendor payout, by payment id. */
  payLinks: Map<string, { sentTo: string; status: string; expiresAt: Date; usedAt: Date | null }>;
  /** staff id → name, for the timeline and decisions. */
  names: Map<string, string>;
  /** Cards and vendor payouts can be used in this mode (never live, never in production). */
  cardsAvailable: boolean;
  /** The request-fee terms in force now, disclosed before paying. */
  fees: SettingValue<"requests.fees">;
  policy: SgoRequestPolicy;
}

/** Everything the request screen shows. Not found for another organization's request or the other mode's. */
export async function loadRequestScreen(actor: SgoActor, requestId: string): Promise<RequestScreen> {
  const sa = serviceActor(actor);
  const detail = await getRequestDetail(actor.orgId, requestId, sa);
  const [disbursements, team, fees, policy] = await Promise.all([listRequestDisbursements(actor.orgId, requestId, sa), loadTeam(actor), getSetting("requests.fees"), getSgoRequestPolicy(actor.orgId)]);
  const db = await getDb();
  const payLinks = new Map<string, { sentTo: string; status: string; expiresAt: Date; usedAt: Date | null }>();
  for (const d of disbursements.filter((x) => x.method === "vendor_payout")) {
    const link = await latestPayLink(db, d.id);
    if (link) payLinks.set(d.id, { sentTo: link.sentTo, status: link.status, expiresAt: link.expiresAt, usedAt: link.usedAt });
  }
  return { detail, disbursements, payLinks, names: teamNames(team), cardsAvailable: paymentPartnerAvailability(actor.mode).available, fees, policy };
}

/** The request counts for the sidebar and home page; zeros if the organization has none. */
export async function loadRequestCounts(actor: SgoActor): Promise<SgoRequestCounts> {
  return sgoRequestCounts(actor.orgId, serviceActor(actor));
}
