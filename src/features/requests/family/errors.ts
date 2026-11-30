/**
 * Turns what the requests, vendors and households services threw into a failure in the family's (or vendor's)
 * language. Services write English for operators; families see a sentence chosen by the error's `details.reason`,
 * its code and, for field problems, the field name. Nothing internal is shown, and unknown English text is never
 * shown on a Spanish screen.
 */
import type { Locale } from "@/i18n";
import { isAppError, type ActionResult, type ErrorCode } from "@/lib/errors";
import { describeForLog } from "@/features/intake/errors";
import { requestCopy, type RequestCopy } from "./copy";

export type RequestActionFailure = Extract<ActionResult<never>, { ok: false }>;

type ErrorKey = Exclude<keyof RequestCopy["errors"], "title" | "fields">;

const REASONS: Readonly<Record<string, ErrorKey>> = {
  vendor_blocked: "vendorBlocked",
  not_draft: "notDraft",
  no_verification: "noVerification",
  verification_ineligible: "verificationIneligible",
  verification_unusable: "verificationUnusable",
  no_price_document: "noPriceDocument",
  copy_changed: "copyChanged",
  not_cancelable: "notCancelable",
  not_waiting: "notWaiting",
  documents_locked: "documentsLocked",
  too_many_documents: "tooManyDocuments",
  receipt_not_allowed: "receiptNotAllowed",
  not_attachable: "notDraft",
};

const CODES: Readonly<Partial<Record<ErrorCode, ErrorKey>>> = {
  unauthenticated: "signInAgain",
  forbidden: "ownerOnly",
  not_found: "notFound",
  rate_limited: "rateLimited",
};

/** Service field names that are not form field names. */
const FIELD_ALIASES: Readonly<Record<string, string>> = { bytes: "file", receiptAmountCents: "amountCents" };

export function requestFailure(code: ErrorCode, message: string, fields?: Record<string, string>): RequestActionFailure {
  return { ok: false, error: { code, message, ...(fields && Object.keys(fields).length > 0 ? { fields } : {}) } };
}

function detail(details: unknown, key: string): unknown {
  return details && typeof details === "object" ? (details as Record<string, unknown>)[key] : undefined;
}

/** Field messages in the family's language, keyed by form field name. */
export function localizeRequestFields(fields: Record<string, string>, locale: Locale): Record<string, string> {
  const t = requestCopy(locale).errors;
  const out: Record<string, string> = {};
  for (const [raw, message] of Object.entries(fields)) {
    const name = FIELD_ALIASES[raw] ?? raw;
    const known = Object.prototype.hasOwnProperty.call(t.fields, name) ? t.fields[name] : undefined;
    out[name] = known ?? (locale === "en" ? message : t.generic);
  }
  return out;
}

/** The failure for anything a service threw. Unexpected errors are logged without family data. */
export function localizeRequestError(e: unknown, locale: Locale): RequestActionFailure {
  const t = requestCopy(locale).errors;
  if (!isAppError(e)) {
    console.error(`[requests] unexpected error: ${describeForLog(e)}`);
    return requestFailure("internal", t.generic);
  }
  const reason = detail(e.details, "reason");
  const rawFields = detail(e.details, "fields");
  const fields = rawFields && typeof rawFields === "object" ? localizeRequestFields(Object.fromEntries(Object.entries(rawFields as Record<string, unknown>).filter((kv): kv is [string, string] => typeof kv[1] === "string")), locale) : undefined;
  if (typeof reason === "string" && REASONS[reason]) return requestFailure(e.code, t[REASONS[reason]], fields);
  if (e.code === "not_found" && /^Organization/.test(e.message)) return requestFailure(e.code, t.orgUnavailable, { sgoOrgId: t.fields.sgoOrgId! });
  if (e.code === "not_found" && /^Vendor/.test(e.message)) return requestFailure(e.code, t.fields.vendor!, { vendor: t.fields.vendor! });
  if (e.code === "validation_failed") {
    if (fields?.category && /not take/i.test(e.message)) return requestFailure(e.code, t.categoryNotAccepted, { category: t.categoryNotAccepted });
    if (fields && (fields.servicePeriodEnd || fields.servicePeriodStart) && /period|starts/i.test(e.message)) return requestFailure(e.code, t.period, fields);
    const values = fields ? Object.values(fields) : [];
    return requestFailure(e.code, values.length === 1 ? values[0]! : t.generic, fields);
  }
  return requestFailure(e.code, t[CODES[e.code] ?? "generic"]);
}
