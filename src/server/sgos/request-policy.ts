import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import { REQUEST_CATEGORIES, type RequestCategory } from "@/db/schema";
import { now } from "@/lib/clock";
import { invalid } from "@/lib/errors";
import { audit } from "@/server/audit";
import { auditContextOf, authorize, loadSgo, type SgoActor, type SgoProfile } from "./access";
import { cleanText, hasControlChars } from "./identity";

/**
 * An SGO's settings for purchase requests that families start themselves (src/server/requests).
 *
 * POLICY (sources are silent): the proposed rules require "timely submission of receipts" on the wallet's receipt
 * branch (docs/reference/money-movement/01-rules.md F1, F9) but never say what timely means. DEFAULT_RECEIPT_WINDOW_DAYS
 * is the platform's default; each SGO may set its own window within RECEIPT_WINDOW_LIMITS. It is a product setting,
 * not a reading of the rules.
 */
export const DEFAULT_RECEIPT_WINDOW_DAYS = 30;
export const RECEIPT_WINDOW_LIMITS = { min: 1, max: 365 } as const;
/** POLICY: length of the public note families see next to the SGO when choosing where to send a request. */
export const MAX_REQUEST_NOTE_LENGTH = 280;

export interface SgoRequestPolicy {
  orgId: string;
  /** Off until the SGO turns it on. */
  acceptsRequests: boolean;
  requestNote: string | null;
  /** The SGO's own window, or null for the platform default. */
  receiptWindowDays: number | null;
  /** The window that applies (the SGO's own, else DEFAULT_RECEIPT_WINDOW_DAYS). */
  effectiveReceiptWindowDays: number;
  /** Categories accepted; null means every category. */
  allowedCategories: RequestCategory[] | null;
}

export type SgoRequestPolicyPatch = Partial<Pick<SgoRequestPolicy, "acceptsRequests" | "requestNote" | "receiptWindowDays" | "allowedCategories">>;

function isCategory(v: unknown): v is RequestCategory {
  return typeof v === "string" && (REQUEST_CATEGORIES as readonly string[]).includes(v);
}

/** The policy as stored on a profile. Unknown stored category names are ignored rather than trusted. */
export function requestPolicyOf(profile: Pick<SgoProfile, "orgId" | "acceptsRequests" | "requestNote" | "receiptWindowDays" | "allowedRequestCategories">): SgoRequestPolicy {
  const stored = Array.isArray(profile.allowedRequestCategories) ? profile.allowedRequestCategories.filter(isCategory) : null;
  return {
    orgId: profile.orgId,
    acceptsRequests: profile.acceptsRequests,
    requestNote: profile.requestNote,
    receiptWindowDays: profile.receiptWindowDays,
    effectiveReceiptWindowDays: profile.receiptWindowDays ?? DEFAULT_RECEIPT_WINDOW_DAYS,
    allowedCategories: stored === null ? null : REQUEST_CATEGORIES.filter((c) => stored.includes(c)),
  };
}

const patchSchema = z
  .strictObject({
    acceptsRequests: z.boolean({ error: "Choose on or off." }),
    requestNote: z
      .string()
      .nullable()
      .transform((v, ctx) => {
        if (v === null) return null;
        if (hasControlChars(v.replace(/[\t\r\n]/g, " "))) {
          ctx.addIssue({ code: "custom", message: "The note contains characters that are not allowed." });
          return z.NEVER;
        }
        const clean = cleanText(v);
        if (clean.length === 0) return null;
        if (Array.from(clean).length > MAX_REQUEST_NOTE_LENGTH) {
          ctx.addIssue({ code: "custom", message: `Keep the note to ${MAX_REQUEST_NOTE_LENGTH} characters.` });
          return z.NEVER;
        }
        return clean;
      }),
    receiptWindowDays: z
      .number({ error: "Enter a whole number of days." })
      .int("Enter a whole number of days.")
      .min(RECEIPT_WINDOW_LIMITS.min, `At least ${RECEIPT_WINDOW_LIMITS.min} day.`)
      .max(RECEIPT_WINDOW_LIMITS.max, `At most ${RECEIPT_WINDOW_LIMITS.max} days.`)
      .nullable(),
    allowedCategories: z
      .array(z.enum(REQUEST_CATEGORIES as [RequestCategory, ...RequestCategory[]], { error: "Unknown category." }))
      .min(1, "Choose at least one category, or allow every category.")
      .nullable()
      .transform((list) => (list === null ? null : REQUEST_CATEGORIES.filter((c) => list.includes(c)))),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "Nothing to update.");

export async function getSgoRequestPolicy(orgId: string, dbOrTx?: DbOrTx): Promise<SgoRequestPolicy> {
  const db = dbOrTx ?? (await getDb());
  const { profile } = await loadSgo(db, orgId);
  return requestPolicyOf(profile);
}

/**
 * Changes the SGO's purchase-request settings. Owners and admins of the SGO, or a platform admin. Audited as
 * "sgo.request_policy_update" with before and after values.
 */
export async function updateSgoRequestPolicy(orgId: string, patch: SgoRequestPolicyPatch, actor: SgoActor, dbOrTx?: DbOrTx): Promise<SgoRequestPolicy> {
  const parsed = patchSchema.safeParse(patch);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "form"] ??= issue.message;
    throw invalid("Check the request settings.", { fields });
  }
  const next = parsed.data;
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    await authorize(tx, actor, "manage", orgId);
    const { profile } = await loadSgo(tx, orgId, { forUpdate: true });
    const before = requestPolicyOf(profile);
    const [updated] = await tx
      .update(schema.sgoProfiles)
      .set({
        ...(next.acceptsRequests !== undefined ? { acceptsRequests: next.acceptsRequests } : {}),
        ...(next.requestNote !== undefined ? { requestNote: next.requestNote } : {}),
        ...(next.receiptWindowDays !== undefined ? { receiptWindowDays: next.receiptWindowDays } : {}),
        ...(next.allowedCategories !== undefined ? { allowedRequestCategories: next.allowedCategories } : {}),
        updatedAt: now(),
      })
      .where(eq(schema.sgoProfiles.orgId, orgId))
      .returning();
    const after = requestPolicyOf(updated);
    const ctx = auditContextOf(actor);
    await audit(
      {
        actor: ctx.actor,
        orgId,
        action: "sgo.request_policy_update",
        target: { type: "sgo", id: orgId },
        metadata: {
          from: { acceptsRequests: before.acceptsRequests, hasNote: before.requestNote !== null, receiptWindowDays: before.receiptWindowDays, allowedCategories: before.allowedCategories },
          to: { acceptsRequests: after.acceptsRequests, hasNote: after.requestNote !== null, receiptWindowDays: after.receiptWindowDays, allowedCategories: after.allowedCategories },
          ...(ctx.systemReason ? { systemReason: ctx.systemReason } : {}),
        },
        request: ctx.request,
      },
      tx,
    );
    return after;
  });
}
