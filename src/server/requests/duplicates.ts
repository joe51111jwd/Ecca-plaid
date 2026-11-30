import { and, eq, inArray, ne } from "drizzle-orm";
import { schema, type DbOrTx } from "@/db/client";
import type { PurchaseRequestStatus } from "@/db/schema";
import { MS } from "@/lib/clock";
import type { RequestRow } from "./internal";
import { DUPLICATE_AMOUNT_WINDOW_DAYS, DUPLICATE_COUNTED_STATUSES } from "./policy";

/**
 * Duplicate detection (proposed Reg. 1.25F-3(c)(5)(i): systems "to prevent and detect the duplication of scholarship
 * awards to the same student for the same ... expense"; 01-rules.md F5, F6; sgo-verification-rules.md F71).
 *
 * Two requests are a possible duplicate when they are for the same student and the same vendor (after merges), in the
 * same mode, and at least one of: the same vendor reference; overlapping service periods; the same amount within
 * DUPLICATE_AMOUNT_WINDOW_DAYS. Drafts, declined, canceled and expired requests are not counted.
 *
 * Inside the SGO the match is shown in full. For another SGO only three facts are shown: that a matching request
 * exists, a coarse status, and its approved or paid amount. Never which organization, its id, its dates or why it
 * matched.
 */

export type DuplicateReason = "same_reference" | "overlapping_period" | "same_amount_in_window";

export interface InternalDuplicate {
  requestId: string;
  status: PurchaseRequestStatus;
  amountCents: number;
  approvedAmountCents: number | null;
  paidAmountCents: number | null;
  vendorReference: string | null;
  servicePeriodStart: string | null;
  servicePeriodEnd: string | null;
  submittedAt: Date | null;
  reasons: DuplicateReason[];
}

/** What one SGO may learn about another SGO's matching request. */
export interface ExternalDuplicate {
  status: "under_review" | "approved" | "paid";
  /** The approved or paid amount; null while the other organization has not decided. */
  amountCents: number | null;
}

export interface DuplicateSignals {
  withinSgo: InternalDuplicate[];
  otherSgos: ExternalDuplicate[];
  /** Codes an approval must acknowledge: "duplicate_within_sgo", "duplicate_other_sgo". */
  codes: string[];
}

type Candidate = Pick<
  RequestRow,
  "id" | "sgoOrgId" | "status" | "amountCents" | "approvedAmountCents" | "paidAmountCents" | "vendorReference" | "vendorReferenceKey" | "servicePeriodStart" | "servicePeriodEnd" | "submittedAt" | "createdAt"
>;

function overlaps(a: Pick<Candidate, "servicePeriodStart" | "servicePeriodEnd">, b: Pick<Candidate, "servicePeriodStart" | "servicePeriodEnd">): boolean {
  if (!a.servicePeriodStart || !b.servicePeriodStart) return false;
  const aEnd = a.servicePeriodEnd ?? a.servicePeriodStart;
  const bEnd = b.servicePeriodEnd ?? b.servicePeriodStart;
  // ISO dates compare correctly as strings.
  return a.servicePeriodStart <= bEnd && b.servicePeriodStart <= aEnd;
}

/** Why `other` may duplicate `subject` (empty when it does not). Pure. */
export function duplicateReasons(subject: Candidate, other: Candidate, windowDays = DUPLICATE_AMOUNT_WINDOW_DAYS): DuplicateReason[] {
  const reasons: DuplicateReason[] = [];
  if (subject.vendorReferenceKey && other.vendorReferenceKey && subject.vendorReferenceKey === other.vendorReferenceKey) reasons.push("same_reference");
  if (overlaps(subject, other)) reasons.push("overlapping_period");
  if (subject.amountCents === other.amountCents) {
    const a = (subject.submittedAt ?? subject.createdAt).getTime();
    const b = (other.submittedAt ?? other.createdAt).getTime();
    if (Math.abs(a - b) <= windowDays * MS.day) reasons.push("same_amount_in_window");
  }
  return reasons;
}

function externalStatus(status: PurchaseRequestStatus): ExternalDuplicate["status"] {
  if (status === "approved") return "approved";
  if (status === "paid" || status === "closed") return "paid";
  return "under_review";
}

const CANDIDATE_COLUMNS = {
  id: schema.purchaseRequests.id,
  sgoOrgId: schema.purchaseRequests.sgoOrgId,
  studentMemberId: schema.purchaseRequests.studentMemberId,
  vendorId: schema.purchaseRequests.vendorId,
  mode: schema.purchaseRequests.mode,
  status: schema.purchaseRequests.status,
  amountCents: schema.purchaseRequests.amountCents,
  approvedAmountCents: schema.purchaseRequests.approvedAmountCents,
  paidAmountCents: schema.purchaseRequests.paidAmountCents,
  vendorReference: schema.purchaseRequests.vendorReference,
  vendorReferenceKey: schema.purchaseRequests.vendorReferenceKey,
  servicePeriodStart: schema.purchaseRequests.servicePeriodStart,
  servicePeriodEnd: schema.purchaseRequests.servicePeriodEnd,
  submittedAt: schema.purchaseRequests.submittedAt,
  createdAt: schema.purchaseRequests.createdAt,
};

type Subject = Candidate & Pick<RequestRow, "studentMemberId" | "vendorId" | "mode">;

/** The signals for `request` among `candidates` (any rows; only the same student, vendor and mode count). Pure. */
function signalsAmong(request: Subject, candidates: readonly Subject[]): DuplicateSignals {
  const withinSgo: InternalDuplicate[] = [];
  const otherSgos: ExternalDuplicate[] = [];
  for (const c of candidates) {
    if (c.id === request.id || c.studentMemberId !== request.studentMemberId || c.vendorId !== request.vendorId || c.mode !== request.mode) continue;
    if (!DUPLICATE_COUNTED_STATUSES.includes(c.status)) continue;
    const reasons = duplicateReasons(request, c);
    if (reasons.length === 0) continue;
    if (c.sgoOrgId === request.sgoOrgId) {
      withinSgo.push({
        requestId: c.id,
        status: c.status,
        amountCents: c.amountCents,
        approvedAmountCents: c.approvedAmountCents,
        paidAmountCents: c.paidAmountCents,
        vendorReference: c.vendorReference,
        servicePeriodStart: c.servicePeriodStart,
        servicePeriodEnd: c.servicePeriodEnd,
        submittedAt: c.submittedAt,
        reasons,
      });
    } else {
      otherSgos.push({ status: externalStatus(c.status), amountCents: c.paidAmountCents ?? c.approvedAmountCents ?? null });
    }
  }
  withinSgo.sort((a, b) => (a.submittedAt?.getTime() ?? 0) - (b.submittedAt?.getTime() ?? 0) || a.requestId.localeCompare(b.requestId));
  // Order carries no information about the other organizations.
  otherSgos.sort((a, b) => a.status.localeCompare(b.status) || (a.amountCents ?? -1) - (b.amountCents ?? -1));
  const codes = [...(withinSgo.length > 0 ? ["duplicate_within_sgo"] : []), ...(otherSgos.length > 0 ? ["duplicate_other_sgo"] : [])];
  return { withinSgo, otherSgos, codes };
}

/** The duplicate signals for a request, as its own SGO may see them. */
export async function findDuplicateSignals(db: DbOrTx, request: RequestRow): Promise<DuplicateSignals> {
  const r = schema.purchaseRequests;
  const candidates = await db
    .select(CANDIDATE_COLUMNS)
    .from(r)
    .where(and(eq(r.studentMemberId, request.studentMemberId), eq(r.vendorId, request.vendorId), eq(r.mode, request.mode), ne(r.id, request.id), inArray(r.status, [...DUPLICATE_COUNTED_STATUSES])));
  return signalsAmong(request, candidates);
}

/**
 * findDuplicateSignals for many requests at once (one query), for list screens. The result for each request is the
 * same as findDuplicateSignals would return for it. Keyed by request id.
 */
export async function findDuplicateSignalsForMany(db: DbOrTx, requests: readonly RequestRow[]): Promise<Map<string, DuplicateSignals>> {
  const out = new Map<string, DuplicateSignals>();
  if (requests.length === 0) return out;
  const r = schema.purchaseRequests;
  const students = [...new Set(requests.map((x) => x.studentMemberId))];
  const vendors = [...new Set(requests.map((x) => x.vendorId))];
  const candidates = await db
    .select(CANDIDATE_COLUMNS)
    .from(r)
    .where(and(inArray(r.studentMemberId, students), inArray(r.vendorId, vendors), inArray(r.status, [...DUPLICATE_COUNTED_STATUSES])));
  for (const request of requests) out.set(request.id, signalsAmong(request, candidates));
  return out;
}

/**
 * The duplicate signals not covered by an acknowledgement made at approval: a code that was not acknowledged, a
 * request of this SGO that was not among the acknowledged matches, or more matches at other SGOs than were
 * acknowledged. Pure.
 */
export function unacknowledgedDuplicates(signals: DuplicateSignals, ack: { codes: string[]; matches?: { withinSgoRequestIds: string[]; otherSgoCount: number } } | null): string[] {
  const codes = new Set(ack?.codes ?? []);
  const out = signals.codes.filter((c) => !codes.has(c));
  if (ack?.matches) {
    const known = new Set(ack.matches.withinSgoRequestIds);
    if (codes.has("duplicate_within_sgo") && signals.withinSgo.some((d) => !known.has(d.requestId))) out.push("duplicate_within_sgo");
    if (codes.has("duplicate_other_sgo") && signals.otherSgos.length > ack.matches.otherSgoCount) out.push("duplicate_other_sgo");
  }
  return [...new Set(out)];
}
