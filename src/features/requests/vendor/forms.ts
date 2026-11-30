/**
 * Reads the vendor's payment form into the disbursements service's VendorAcceptInput. Only shape is checked here; the
 * service validates the content (names, email, phone, lengths) and the exact words (by their SHA-256). Every
 * statement checkbox and the authority checkbox must be ticked; the instant payout needs its own tick and the fee
 * the vendor was shown. Pure.
 */
import type { Locale } from "@/i18n";
import { requestCopy } from "../family/copy";
import { STATEMENT_KEYS } from "./statements";

export interface AcceptFormData {
  legalName: string;
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  licenceNote?: string;
  locale: Locale;
  statements: { notRelated: true; amountIsStudentCost: true; returnsExcess: true };
  shownSha256?: string;
  payout: { speed: "standard" } | { speed: "instant"; instantFeeCents: number; instantShownSha256?: string };
}

export type ParsedAccept = { ok: true; data: AcceptFormData } | { ok: false; message: string; fields: Record<string, string> };

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}
const ticked = (form: FormData, name: string) => text(form, name) === "1";
const sha = (v: string) => (/^[0-9a-f]{64}$/.test(v) ? v : undefined);

export function parseAcceptForm(form: FormData, locale: Locale): ParsedAccept {
  const t = requestCopy(locale).pay;
  const fields: Record<string, string> = {};
  for (const key of STATEMENT_KEYS) if (!ticked(form, key)) fields[key] = t.statementRequired;
  if (!ticked(form, "authority")) fields.authority = t.statementRequired;
  const speed = text(form, "speed") === "instant" ? "instant" : "standard";
  let payout: AcceptFormData["payout"] = { speed: "standard" };
  if (speed === "instant") {
    const fee = Number(text(form, "instantFeeCents"));
    if (!ticked(form, "instantAgree") || !Number.isSafeInteger(fee) || fee <= 0) fields.instantAgree = t.statementRequired;
    payout = { speed: "instant", instantFeeCents: fee, instantShownSha256: sha(text(form, "instantSha")) };
  }
  for (const name of ["legalName", "contactName", "contactEmail"] as const) if (text(form, name).trim() === "") fields[name] = t.required;
  if (Object.keys(fields).length > 0) return { ok: false, message: t.statementRequired, fields };
  const phone = text(form, "contactPhone").trim();
  const licence = text(form, "licenceNote").trim();
  return {
    ok: true,
    data: {
      legalName: text(form, "legalName"),
      contactName: text(form, "contactName"),
      contactEmail: text(form, "contactEmail").trim(),
      ...(phone ? { contactPhone: phone } : {}),
      ...(licence ? { licenceNote: licence } : {}),
      locale,
      statements: { notRelated: true, amountIsStudentCost: true, returnsExcess: true },
      shownSha256: sha(text(form, "sha")),
      payout,
    },
  };
}

/** The vendor's "something is wrong" answer. */
export function parseDisputeForm(form: FormData): { code: "not_ours" | "amount_wrong"; note?: string } | null {
  const code = text(form, "code");
  if (code !== "not_ours" && code !== "amount_wrong") return null;
  const note = text(form, "note").trim();
  return note ? { code, note } : { code };
}
