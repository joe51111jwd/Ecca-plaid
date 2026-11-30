/**
 * Reads the wizard's form posts into the shapes the services take, with field messages in the family's language. Only
 * shape and limits are checked here so the family hears about a problem on the step where they typed it; the services
 * validate everything again. Pure: FormData in, plain data out.
 */
import { REQUEST_CATEGORIES, VENDOR_KINDS, type RequestCategory, type VendorKind } from "@/db/schema";
import type { Locale } from "@/i18n";
import { MAX_REQUEST_CENTS, REQUEST_LIMITS } from "@/server/requests";
import { charLength, cleanLine, hasUnsafeChars, normalizeEmail, parseWebsite, VENDOR_LIMITS } from "@/server/vendors";
import { requestCopy } from "./copy";
import type { PendingExpense } from "./pending";

export type FieldErrors = Record<string, string>;
export type Parsed<T> = { ok: true; data: T } | { ok: false; fields: FieldErrors };

export function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

export function checked(form: FormData, name: string): boolean {
  const v = text(form, name);
  return v === "1" || v === "on" || v === "true";
}

function isIsoDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === value;
}

/* ------------------------------------------------------------------------------------------- step 1 */

export type VendorChoice =
  /** Keep the provider already chosen. */
  | { kind: "keep" }
  /** One of the search results (checked again against a fresh search by the action). */
  | { kind: "picked"; vendorId: string }
  | { kind: "new"; name: string; vendorKind: VendorKind; website: string | null; contactEmail: string | null };

export interface WhoForm {
  intent: "search" | "continue";
  /** What is in the search box now (it may have been edited since the results were shown). */
  query: string;
  /** The search that produced the results the family picked from (the page's hidden `shownQ`). */
  shownQuery: string;
  studentMemberId: string | null;
  vendor: VendorChoice | null;
}

/** Step 1. `search` saves the student and searches; `continue` needs a student and a provider. */
export function parseWhoForm(form: FormData, locale: Locale): Parsed<WhoForm> {
  const t = requestCopy(locale);
  const fields: FieldErrors = {};
  const intent = text(form, "intent") === "search" ? "search" : "continue";
  const query = cleanLine(text(form, "q")).slice(0, VENDOR_LIMITS.searchQuery.max);
  const shownQuery = cleanLine(text(form, "shownQ")).slice(0, VENDOR_LIMITS.searchQuery.max);
  const student = text(form, "studentMemberId").trim();
  const studentMemberId = student.length > 0 && student.length <= 128 ? student : null;
  if (intent === "search") return { ok: true, data: { intent, query, shownQuery, studentMemberId, vendor: null } };
  const choice = text(form, "vendorChoice").trim();
  let vendor: VendorChoice | null = null;
  if (choice === "keep") vendor = { kind: "keep" };
  else if (choice === "new") {
    const name = cleanLine(text(form, "vendorName"));
    const kindRaw = text(form, "vendorKind");
    const websiteRaw = text(form, "vendorWebsite").trim();
    const emailRaw = text(form, "vendorEmail").trim();
    if (hasUnsafeChars(text(form, "vendorName")) || charLength(name) < VENDOR_LIMITS.name.min || charLength(name) > VENDOR_LIMITS.name.max) fields["vendor.name"] = t.errors.fields["vendor.name"]!;
    const vendorKind = (VENDOR_KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as VendorKind) : null;
    if (!vendorKind) fields["vendor.kind"] = t.errors.fields["vendor.kind"]!;
    const website = websiteRaw ? parseWebsite(websiteRaw) : null;
    if (websiteRaw && !website) fields["vendor.website"] = t.errors.fields["vendor.website"]!;
    const email = emailRaw ? normalizeEmail(emailRaw) : null;
    if (emailRaw && !email) fields["vendor.contactEmail"] = t.errors.fields["vendor.contactEmail"]!;
    vendor = { kind: "new", name, vendorKind: vendorKind ?? "other", website: website?.url ?? null, contactEmail: email };
  } else if (/^[A-Za-z0-9_-]{1,128}$/.test(choice)) vendor = { kind: "picked", vendorId: choice };

  if (!studentMemberId) fields.studentMemberId = t.who.chooseStudent;
  if (!vendor) fields.vendor = t.who.chooseVendor;
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, data: { intent, query, shownQuery, studentMemberId, vendor } };
}

/**
 * The searches a picked vendor id is checked against, in order: the one whose results were on the screen, then
 * whatever is in the search box now. A family may edit or clear the box after picking a result and press Continue;
 * checking only the box would then refuse a vendor they were legitimately shown. Either search is the family's own
 * picker (searchVendors' visibility rules apply to both), so trying both reveals nothing new.
 */
export function vendorSearchQueries(data: Pick<WhoForm, "query" | "shownQuery">): string[] {
  // A search the vendors service would refuse (control or bidi characters) could only fail the whole step.
  return [...new Set([data.shownQuery, data.query])].filter((q) => !hasUnsafeChars(q));
}

/* ------------------------------------------------------------------------------------------- step 2 */

/** Step 2: the expense. Amount comes in cents from the money field's hidden input. */
export function parseExpenseForm(form: FormData, locale: Locale): Parsed<PendingExpense> {
  const t = requestCopy(locale);
  const f = t.errors.fields;
  const fields: FieldErrors = {};
  const categoryRaw = text(form, "category");
  const category = (REQUEST_CATEGORIES as readonly string[]).includes(categoryRaw) ? (categoryRaw as RequestCategory) : null;
  if (!category) fields.category = f.category!;

  const descriptionRaw = text(form, "description");
  const description = descriptionRaw.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (hasUnsafeChars(descriptionRaw) || charLength(description) < REQUEST_LIMITS.description.min || charLength(description) > REQUEST_LIMITS.description.max) fields.description = f.description!;

  const amountRaw = text(form, "amountCents").trim();
  const amountCents = /^\d{1,12}$/.test(amountRaw) ? Number(amountRaw) : NaN;
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_REQUEST_CENTS) fields.amountCents = f.amountCents!;

  const start = text(form, "servicePeriodStart").trim();
  const end = text(form, "servicePeriodEnd").trim();
  if (start && !isIsoDate(start)) fields.servicePeriodStart = f.servicePeriodStart!;
  if (end && !isIsoDate(end)) fields.servicePeriodEnd = f.servicePeriodEnd!;
  if (end && !start && !fields.servicePeriodEnd) fields.servicePeriodStart = f.servicePeriodStart!;
  if (start && end && isIsoDate(start) && isIsoDate(end)) {
    if (end < start) fields.servicePeriodEnd = t.errors.period;
    else if ((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000 > REQUEST_LIMITS.servicePeriodDays) fields.servicePeriodEnd = f.servicePeriodEnd!;
  }

  const refRaw = text(form, "vendorReference");
  const vendorReference = cleanLine(refRaw);
  if (hasUnsafeChars(refRaw) || charLength(vendorReference) > REQUEST_LIMITS.vendorReference) fields.vendorReference = f.vendorReference!;

  if (Object.keys(fields).length > 0 || !category) return { ok: false, fields };
  return {
    ok: true,
    data: {
      category,
      description,
      amountCents,
      servicePeriodStart: start || null,
      servicePeriodEnd: end || null,
      vendorReference: vendorReference || null,
      alreadyPaid: checked(form, "alreadyPaid"),
      chargedByStudentSchool: checked(form, "chargedByStudentSchool"),
    },
  };
}

/* --------------------------------------------------------------------------------------- receipts */

/** The receipt form's amount (cents from the money field). */
export function parseReceiptAmount(form: FormData, locale: Locale): Parsed<number> {
  const raw = text(form, "amountCents").trim();
  const cents = /^\d{1,12}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_REQUEST_CENTS) return { ok: false, fields: { amountCents: requestCopy(locale).errors.fields.amountCents! } };
  return { ok: true, data: cents };
}
