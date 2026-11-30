import { z } from "zod";
import { PAYMENT_ROUTES, REQUEST_CATEGORIES, type PaymentRoute, type RequestCategory, type SgoVendorApprovalStatus, type VendorStatus } from "@/db/schema";
import { AppError, invalid } from "@/lib/errors";
import { parseUsdToCents } from "@/lib/money";
import { parsePercentToBps, isCalendarDate } from "@/features/admin/forms";
import { parseForm, readAll, readFile, readFlag, readOptional, readText } from "@/features/sgo/form-data";

/**
 * Reading the request screens' forms. Each `*FromForm` turns FormData into the exact input the owning service takes;
 * the services validate again and are the authority. Field names here are the form controls' names, so an error is
 * shown next to the control it came from (see withFieldNames).
 */

const ID = /^[A-Za-z0-9_-]{1,128}$/;

function idField(formData: FormData, name: string, what: string): string {
  const value = readText(formData, name);
  if (!ID.test(value)) throw invalid(`${what} is missing. Reload the page and try again.`, { fields: { [name]: "Missing." } });
  return value;
}

/** A dollar amount ("1,250", "$1,250.00") as whole cents, more than zero. */
export function readAmount(formData: FormData, name: string, label: string): number {
  const raw = readText(formData, name);
  if (raw === "") throw invalid(`Enter ${label}.`, { fields: { [name]: `Enter ${label}.` } });
  const cents = parseUsdToCents(raw);
  if (cents === null) throw invalid(`Enter ${label} as a dollar amount.`, { fields: { [name]: "Enter a dollar amount, for example 1,250.00." } });
  if (cents <= 0) throw invalid(`${label.charAt(0).toUpperCase()}${label.slice(1)} must be more than zero.`, { fields: { [name]: "More than zero." } });
  return cents;
}

/** An optional dollar amount: undefined when blank. */
export function readOptionalAmount(formData: FormData, name: string, label: string): number | undefined {
  return readText(formData, name) === "" ? undefined : readAmount(formData, name, label);
}

function readDay(formData: FormData, name: string, label: string): string {
  const value = readText(formData, name);
  if (!isCalendarDate(value)) throw invalid(`Enter ${label} as a full date.`, { fields: { [name]: "Enter a full date." } });
  return value;
}

/**
 * Renames the field keys of a validation error thrown by a service to the form's control names (the services name
 * fields after their inputs, e.g. "amountCents"), so the message appears next to the right control.
 */
export async function withFieldNames<T>(work: Promise<T>, names: Readonly<Record<string, string>>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    if (e instanceof AppError && e.details && typeof e.details === "object" && "fields" in e.details) {
      const details = e.details as { fields?: Record<string, string> };
      if (details.fields) {
        const fields: Record<string, string> = {};
        for (const [k, v] of Object.entries(details.fields)) fields[names[k] ?? k] ??= v;
        throw new AppError(e.code, e.message, { ...details, fields });
      }
    }
    throw e;
  }
}

export function requestIdFromForm(formData: FormData): string {
  return idField(formData, "requestId", "The request");
}

export function disbursementIdFromForm(formData: FormData): string {
  return idField(formData, "disbursementId", "The payment");
}

/* ------------------------------------------------------------------------------------------- decide */

export interface ApproveForm {
  requestId: string;
  amountCents: number;
  route: PaymentRoute;
  notes: string | null;
  chargedByStudentSchool?: boolean;
  acknowledgeDuplicates?: { note: string };
  acknowledgeRelatedParty?: { note: string };
}

export function approveFromForm(formData: FormData): ApproveForm {
  const requestId = requestIdFromForm(formData);
  const route = readText(formData, "route");
  if (!(PAYMENT_ROUTES as readonly string[]).includes(route)) throw invalid("Choose how the expense will be paid.", { fields: { route: "Choose a route." } });
  if (!readFlag(formData, "remindersRead")) throw invalid("Confirm that you have read the reminders before approving.", { fields: { remindersRead: "Required." } });
  const school = readText(formData, "chargedBySchool");
  if (school !== "" && school !== "family" && school !== "yes" && school !== "no") throw invalid("Choose who charges the expense.", { fields: { chargedBySchool: "Unknown." } });
  const dup = readOptional(formData, "duplicateNote");
  const related = readOptional(formData, "relatedPartyNote");
  return {
    requestId,
    amountCents: readAmount(formData, "amount", "the approved amount"),
    route: route as PaymentRoute,
    notes: readOptional(formData, "notes"),
    ...(school === "yes" ? { chargedByStudentSchool: true } : school === "no" ? { chargedByStudentSchool: false } : {}),
    ...(dup ? { acknowledgeDuplicates: { note: dup } } : {}),
    ...(related ? { acknowledgeRelatedParty: { note: related } } : {}),
  };
}

/** Service field → form control, for approveRequest. */
export const APPROVE_FIELDS = Object.freeze({ amountCents: "amount", route: "route", notes: "notes", "acknowledgeDuplicates.note": "duplicateNote", "acknowledgeRelatedParty.note": "relatedPartyNote" });

export function messageFromForm(formData: FormData): { requestId: string; message: string } {
  return { requestId: requestIdFromForm(formData), message: readText(formData, "message") };
}

export function reasonFromForm(formData: FormData): { requestId: string; reason: string } {
  return { requestId: requestIdFromForm(formData), reason: readText(formData, "reason") };
}

/* ---------------------------------------------------------------------------------------------- pay */

export function payLinkFromForm(formData: FormData): { requestId: string; amountCents?: number; sendTo?: string } {
  const sendTo = readOptional(formData, "sendTo");
  const amountCents = readOptionalAmount(formData, "amount", "the amount");
  return { requestId: requestIdFromForm(formData), ...(amountCents !== undefined ? { amountCents } : {}), ...(sendTo ? { sendTo } : {}) };
}

export function issueCardFromForm(formData: FormData): { requestId: string; amountCents?: number } {
  const amountCents = readOptionalAmount(formData, "amount", "the card limit");
  return { requestId: requestIdFromForm(formData), ...(amountCents !== undefined ? { amountCents } : {}) };
}

export interface RecordPaymentForm {
  requestId: string;
  input: {
    method: "check" | "ach" | "other";
    reference: string;
    paidOn: string;
    amountCents: number;
    proofDocument?: { bytes: Uint8Array; filename: string; contentType: string };
    duplicateCheck?: { confirmed: true; note?: string };
  };
}

export async function recordPaymentFromForm(formData: FormData): Promise<RecordPaymentForm> {
  const requestId = requestIdFromForm(formData);
  const method = readText(formData, "method");
  if (method !== "check" && method !== "ach" && method !== "other") throw invalid("Choose check, ACH or other.", { fields: { method: "Choose one." } });
  const file = readFile(formData, "proof");
  const dupNote = readOptional(formData, "duplicateNote");
  return {
    requestId,
    input: {
      method,
      reference: readText(formData, "reference"),
      paidOn: readDay(formData, "paidOn", "the day paid"),
      amountCents: readAmount(formData, "amount", "the amount paid"),
      ...(file ? { proofDocument: { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name, contentType: file.type } } : {}),
      ...(readFlag(formData, "duplicateCheck") ? { duplicateCheck: { confirmed: true as const, ...(dupNote ? { note: dupNote } : {}) } } : {}),
    },
  };
}

export const RECORD_FIELDS = Object.freeze({ amountCents: "amount", reference: "reference", paidOn: "paidOn", method: "method", proofDocument: "proof", duplicateCheck: "duplicateCheck", "duplicateCheck.confirmed": "duplicateCheck", "duplicateCheck.note": "duplicateNote" });

export function cancelPaymentFromForm(formData: FormData): { disbursementId: string; reason: string } {
  return { disbursementId: disbursementIdFromForm(formData), reason: readText(formData, "reason") };
}

export function simulateChargeFromForm(formData: FormData): { disbursementId: string; amountCents?: number; merchantName?: string } {
  const amountCents = readOptionalAmount(formData, "amount", "the charge");
  const merchantName = readOptional(formData, "merchantName");
  return { disbursementId: disbursementIdFromForm(formData), ...(amountCents !== undefined ? { amountCents } : {}), ...(merchantName ? { merchantName } : {}) };
}

/* --------------------------------------------------------------------------------- receipts, returns */

export function acceptReceiptFromForm(formData: FormData): { requestId: string; receiptId: string; receiptAmountCents: number } {
  return { requestId: requestIdFromForm(formData), receiptId: idField(formData, "receiptId", "The receipt"), receiptAmountCents: readAmount(formData, "amount", "the amount the receipt verifies") };
}

export function rejectReceiptFromForm(formData: FormData): { requestId: string; receiptId: string; reason: string } {
  return { requestId: requestIdFromForm(formData), receiptId: idField(formData, "receiptId", "The receipt"), reason: readText(formData, "reason") };
}

export async function sgoReceiptFromForm(formData: FormData): Promise<{ requestId: string; input: { bytes: Uint8Array; filename: string; contentType: string; amountCents: number } }> {
  const requestId = requestIdFromForm(formData);
  const file = readFile(formData, "file");
  if (!file) throw invalid("Choose the receipt file.", { fields: { file: "Choose a file." } });
  return { requestId, input: { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name, contentType: file.type, amountCents: readAmount(formData, "amount", "the amount on the receipt") } };
}

export function refundFromForm(formData: FormData): { requestId: string; input: { amountCents: number; reference: string; receivedOn: string } } {
  return {
    requestId: requestIdFromForm(formData),
    input: { amountCents: readAmount(formData, "amount", "the amount returned"), reference: readText(formData, "reference"), receivedOn: readDay(formData, "receivedOn", "the day received") },
  };
}

/* ------------------------------------------------------------------------------------------ vendors */

const APPROVAL_CHOICES: readonly SgoVendorApprovalStatus[] = ["pre_approved", "blocked", "none"];

export function vendorApprovalFromForm(formData: FormData): { vendorId: string; status: SgoVendorApprovalStatus; basis: string } {
  const status = readText(formData, "status");
  if (!(APPROVAL_CHOICES as readonly string[]).includes(status)) throw invalid("Choose pre-approve, block or clear.", { fields: { status: "Choose one." } });
  return { vendorId: idField(formData, "vendorId", "The vendor"), status: status as SgoVendorApprovalStatus, basis: readText(formData, "basis") };
}

/* ------------------------------------------------------------------------------------------ settings */

export interface RequestPolicyForm {
  acceptsRequests: boolean;
  requestNote: string | null;
  receiptWindowDays: number | null;
  allowedCategories: RequestCategory[] | null;
}

export function requestPolicyFromForm(formData: FormData): RequestPolicyForm {
  const windowRaw = readText(formData, "receiptWindowDays");
  if (windowRaw !== "" && !/^\d{1,4}$/.test(windowRaw)) throw invalid("Enter the receipt window as a whole number of days.", { fields: { receiptWindowDays: "Whole days." } });
  const scope = readText(formData, "categoryScope");
  if (scope !== "all" && scope !== "some") throw invalid("Choose which kinds of expense you take.", { fields: { categoryScope: "Choose one." } });
  const chosen = readAll(formData, "categories");
  const unknown = chosen.filter((c) => !(REQUEST_CATEGORIES as readonly string[]).includes(c));
  if (unknown.length > 0) throw invalid("Unknown kind of expense.", { fields: { categories: "Unknown." } });
  if (scope === "some" && chosen.length === 0) throw invalid("Choose at least one kind of expense, or take every kind.", { fields: { categories: "Choose at least one." } });
  return {
    acceptsRequests: readFlag(formData, "acceptsRequests"),
    requestNote: readOptional(formData, "requestNote"),
    receiptWindowDays: windowRaw === "" ? null : Number(windowRaw),
    allowedCategories: scope === "all" ? null : (chosen as RequestCategory[]),
  };
}

/* ---------------------------------------------------------------------------------------------- admin */

const VENDOR_STATUSES: readonly VendorStatus[] = ["new", "verified", "blocked"];

export function vendorStatusFromForm(formData: FormData): { vendorId: string; status: VendorStatus; note: string } {
  const status = readText(formData, "status");
  if (!(VENDOR_STATUSES as readonly string[]).includes(status)) throw invalid("Choose a status.", { fields: { status: "Choose one." } });
  return { vendorId: idField(formData, "vendorId", "The vendor"), status: status as VendorStatus, note: readText(formData, "note") };
}

export function mergeVendorsFromForm(formData: FormData): { duplicateId: string; survivorId: string; note: string } {
  const duplicateId = idField(formData, "duplicateId", "The duplicate vendor");
  const survivorRaw = readText(formData, "survivorId");
  if (!ID.test(survivorRaw)) throw invalid("Enter the id of the vendor to keep.", { fields: { survivorId: "Enter a vendor id." } });
  if (survivorRaw === duplicateId) throw invalid("Choose two different vendors.", { fields: { survivorId: "The same vendor." } });
  return { duplicateId, survivorId: survivorRaw, note: readText(formData, "note") };
}

export const REQUEST_FEE_VALUES = ["none", "sgo_invoiced", "vendor_instant_payout"] as const;

/**
 * The request-fee form, mirroring the gift fee-structure form: moving off "none" needs counsel's memo reference and
 * its date (the settings service enforces the reference and date too), and the chosen structure needs a rate.
 */
export function requestFeesSchema(today: string, caps: { sgoFeeMaxBps: number; vendorInstantMaxBps: number }) {
  const percent = (label: string, maxBps: number) =>
    z
      .string()
      .trim()
      .transform((v, ctx) => {
        const bps = v === "" ? 0 : parsePercentToBps(v);
        if (bps === null) {
          ctx.addIssue({ code: "custom", message: `Enter ${label} as a percentage with at most two decimals, like 1.5.` });
          return z.NEVER;
        }
        if (bps > maxBps) {
          ctx.addIssue({ code: "custom", message: `${label} can be at most ${maxBps / 100}%.` });
          return z.NEVER;
        }
        return bps;
      });
  return z
    .object({
      active: z.enum(REQUEST_FEE_VALUES, "Choose a fee structure."),
      sgoFeePercent: percent("The SGO-invoiced rate", caps.sgoFeeMaxBps),
      vendorInstantPercent: percent("The instant payout rate", caps.vendorInstantMaxBps),
      counselMemoRef: z
        .string()
        .trim()
        .max(500, "The counsel memo reference can be at most 500 characters.")
        .transform((v) => (v === "" ? null : v)),
      approvedOn: z.string().trim(),
    })
    .superRefine((v, ctx) => {
      if (v.approvedOn !== "" && !isCalendarDate(v.approvedOn)) ctx.addIssue({ code: "custom", path: ["approvedOn"], message: "Enter the memo date as a full date." });
      else if (v.approvedOn !== "" && v.approvedOn > today) ctx.addIssue({ code: "custom", path: ["approvedOn"], message: "The memo date cannot be in the future." });
      if (v.active === "none") return;
      if (v.counselMemoRef === null) ctx.addIssue({ code: "custom", path: ["counselMemoRef"], message: "Record the reference of counsel's written memo before choosing a fee other than none." });
      if (v.approvedOn === "") ctx.addIssue({ code: "custom", path: ["approvedOn"], message: "Enter the date of counsel's memo." });
      if (v.active === "sgo_invoiced" && v.sgoFeePercent === 0) ctx.addIssue({ code: "custom", path: ["sgoFeePercent"], message: "Enter the rate the SGO would be invoiced." });
      if (v.active === "vendor_instant_payout" && v.vendorInstantPercent === 0) ctx.addIssue({ code: "custom", path: ["vendorInstantPercent"], message: "Enter the rate a vendor would pay for an instant payout." });
    })
    .transform((v) => ({
      active: v.active,
      sgoFeeBps: v.sgoFeePercent,
      vendorInstantPayoutBps: v.vendorInstantPercent,
      counselMemoRef: v.counselMemoRef,
      approvedAt: v.approvedOn === "" ? null : `${v.approvedOn}T00:00:00.000Z`,
    }));
}

export function requestFeesFromForm(formData: FormData, today: string, caps: { sgoFeeMaxBps: number; vendorInstantMaxBps: number }) {
  return parseForm(
    requestFeesSchema(today, caps),
    {
      active: readText(formData, "active"),
      sgoFeePercent: readText(formData, "sgoFeePercent"),
      vendorInstantPercent: readText(formData, "vendorInstantPercent"),
      counselMemoRef: readText(formData, "counselMemoRef"),
      approvedOn: readText(formData, "approvedOn"),
    },
    "Check the request fee details.",
  );
}
