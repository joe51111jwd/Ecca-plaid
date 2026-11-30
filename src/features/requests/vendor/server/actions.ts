"use server";

/**
 * The vendor's answers on /pay/{token}: accept the payment (statements, contact, payout choice) or say that something
 * is wrong. No account: the token in the form is the credential, checked (and rate-limited) by the disbursements
 * service, which records the exact words and audits both answers.
 */
import { isLocale, type Locale } from "@/i18n";
import { isAppError, type ActionResult } from "@/lib/errors";
import { getRequestInfo } from "@/server/auth";
import { vendorAccept, vendorDispute } from "@/server/disbursements";
import { describeForLog } from "@/features/intake/errors";
import { requestCopy } from "../../family/copy";
import { parseAcceptForm, parseDisputeForm } from "../forms";

export interface AcceptedView {
  sgoName: string;
  amountCents: number;
  payoutCents: number;
  feeCents: number;
  speed: "standard" | "instant";
  simulated: boolean;
  signupPath: string;
}

function text(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}

function localeOf(form: FormData): Locale {
  const v = text(form, "lang");
  return isLocale(v) ? v : "en";
}

function failure(e: unknown, locale: Locale): Extract<ActionResult<never>, { ok: false }> {
  const t = requestCopy(locale);
  if (!isAppError(e)) {
    console.error(`[pay] unexpected error: ${describeForLog(e)}`);
    return { ok: false, error: { code: "internal", message: t.errors.generic } };
  }
  const reason = e.details && typeof e.details === "object" ? (e.details as Record<string, unknown>).reason : undefined;
  if (reason === "copy_changed") return { ok: false, error: { code: e.code, message: t.errors.copyChanged } };
  if (reason === "fee_changed" || reason === "instant_not_offered") return { ok: false, error: { code: e.code, message: t.pay.feeChanged } };
  if (e.code === "not_found" || e.code === "rate_limited" || reason === "vendor_blocked") return { ok: false, error: { code: e.code, message: t.pay.unavailable } };
  if (e.code === "validation_failed") {
    const raw = e.details && typeof e.details === "object" ? (e.details as { fields?: Record<string, unknown> }).fields : undefined;
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw ?? {})) if (typeof v === "string") fields[k] = locale === "en" ? v : t.pay.required;
    return { ok: false, error: { code: e.code, message: t.errors.title, ...(Object.keys(fields).length ? { fields } : {}) } };
  }
  return { ok: false, error: { code: e.code, message: t.errors.generic } };
}

export async function payAcceptAction(_prev: unknown, form: FormData): Promise<ActionResult<AcceptedView>> {
  const locale = localeOf(form);
  const parsed = parseAcceptForm(form, locale);
  if (!parsed.ok) return { ok: false, error: { code: "validation_failed", message: parsed.message, fields: parsed.fields } };
  try {
    const r = await vendorAccept(text(form, "token"), parsed.data, { request: await getRequestInfo() });
    return { ok: true, data: { sgoName: r.sgoName, amountCents: r.amountCents, payoutCents: r.payoutCents, feeCents: r.feeCents, speed: r.payoutSpeed, simulated: r.simulated, signupPath: r.businessInvitation.signupPath } };
  } catch (e) {
    return failure(e, locale);
  }
}

export async function payDisputeAction(_prev: unknown, form: FormData): Promise<ActionResult<{ disputed: true }>> {
  const locale = localeOf(form);
  const parsed = parseDisputeForm(form);
  if (!parsed) return { ok: false, error: { code: "validation_failed", message: requestCopy(locale).pay.wrongLead } };
  try {
    await vendorDispute(text(form, "token"), parsed, { request: await getRequestInfo() });
    return { ok: true, data: { disputed: true } };
  } catch (e) {
    return failure(e, locale);
  }
}
