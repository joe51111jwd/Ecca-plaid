"use server";

/**
 * Server actions of the family's purchase-request screens (/apply wizard and /family/requests). Each one reads the
 * form, finds the signed-in person, calls the services with that person as the actor, and either redirects to the
 * next screen or returns an ActionResult in the family's language. The services decide every rule; these only move
 * the family along. Before the draft exists, steps 1 and 2 are kept in the sealed pending cookie.
 */
import { redirect } from "next/navigation";
import { localizeError } from "@/features/intake/errors";
import { parseAddressForm } from "@/features/intake/form-data";
import { isLocale, type Locale } from "@/i18n";
import type { ActionResult } from "@/lib/errors";
import { addMember, updateAddress } from "@/server/households";
import { answerMoreInfo, attachVerification, cancelRequest, confirmPassportReuse, createDraft, getFamilyRequest, removeRequestDocument, submitRequest, updateDraft, type CreateDraftInput, type FamilyRequestView, type UpdateDraftPatch } from "@/server/requests";
import { searchVendors } from "@/server/vendors";
import { requestCopy } from "../copy";
import { localizeRequestError, requestFailure, type RequestActionFailure } from "../errors";
import { checked, parseExpenseForm, parseWhoForm, text, vendorSearchQueries, type VendorChoice } from "../forms";
import { emptyPending, withPrefill, type PendingRequest, type PendingVendor } from "../pending";
import { parsePrefill } from "../prefill";
import { familyRequestHref, stepHref, type WizardStep } from "../wizard";
import { familyForAction, type FamilyContext } from "./context";
import { clearPending, readPending, writePending } from "./pending-cookie";

type Result<T = void> = ActionResult<T>;

function localeOf(form: FormData): Locale {
  const v = text(form, "lang");
  return isLocale(v) ? v : "en";
}

function draftIdOf(form: FormData): string | null {
  const v = text(form, "draft").trim();
  return /^[A-Za-z0-9_-]{1,128}$/.test(v) ? v : null;
}

async function acting(form: FormData): Promise<FamilyContext | RequestActionFailure> {
  const locale = localeOf(form);
  const ctx = await familyForAction(locale);
  return ctx ?? requestFailure("unauthenticated", requestCopy(locale).errors.signInAgain);
}

function isFailure(v: unknown): v is RequestActionFailure {
  return typeof v === "object" && v !== null && (v as { ok?: unknown }).ok === false;
}

/** The pending request on this device for this person (a fresh one, with any prefill carried in the form). */
async function pendingFor(ctx: FamilyContext, form?: FormData): Promise<PendingRequest> {
  const existing = await readPending({ userId: ctx.user.id, householdId: ctx.household.id });
  const prefill = form ? parsePrefill(new URLSearchParams(text(form, "prefill"))).values : {};
  if (existing && existing.mode === ctx.mode) return withPrefill(existing, prefill);
  return emptyPending(ctx.user.id, ctx.household.id, ctx.mode, prefill);
}

function go(draftId: string | null, step: WizardStep, locale: Locale, query: Record<string, string> = {}): never {
  redirect(stepHref(draftId, step, locale, query));
}

function vendorPatch(v: PendingVendor): CreateDraftInput["vendor"] {
  return v.kind === "picked" ? { vendorId: v.vendorId } : { name: v.name, kind: v.vendorKind, website: v.website, contactEmail: v.contactEmail };
}

/* ------------------------------------------------------------------------------------------ step 1 */

/** Resolves the vendor choice against a fresh search (a picked id must be one the family may pick). */
async function resolveChoice(ctx: FamilyContext, choice: VendorChoice, queries: string[], current: PendingVendor | null): Promise<PendingVendor | null> {
  if (choice.kind === "keep") return current;
  if (choice.kind === "new") return { kind: "new", name: choice.name, vendorKind: choice.vendorKind, website: choice.website, contactEmail: choice.contactEmail };
  for (const query of queries) {
    const found = (await searchVendors(ctx.household.id, { query, mode: ctx.mode }, ctx.actor)).find((v) => v.id === choice.vendorId);
    if (found) return { kind: "picked", vendorId: found.id, name: found.name, vendorKind: found.kind };
  }
  return null;
}

export async function whoAction(_prev: unknown, form: FormData): Promise<Result<never>> {
  const ctx = await acting(form);
  if (isFailure(ctx)) return ctx;
  const t = ctx.t;
  const parsed = parseWhoForm(form, ctx.locale);
  if (!parsed.ok) return requestFailure("validation_failed", Object.values(parsed.fields).length === 1 ? Object.values(parsed.fields)[0]! : t.errors.title, parsed.fields);
  const data = parsed.data;
  const draftId = draftIdOf(form);
  if (data.studentMemberId && !ctx.household.studentIds.includes(data.studentMemberId)) return requestFailure("validation_failed", t.who.chooseStudent, { studentMemberId: t.who.chooseStudent });

  if (draftId) {
    if (data.intent === "search") go(draftId, "who", ctx.locale, data.query ? { q: data.query } : {});
    const patch: UpdateDraftPatch = { studentMemberId: data.studentMemberId! };
    let current: PendingVendor | null = null;
    try {
      const view = await getFamilyRequest(draftId, ctx.actor);
      current = { kind: "picked", vendorId: view.vendor.id, name: view.vendor.name, vendorKind: view.vendor.kind };
      const vendor = await resolveChoice(ctx, data.vendor!, vendorSearchQueries(data), current);
      if (!vendor) return requestFailure("validation_failed", t.who.chooseVendor, { vendor: t.who.chooseVendor });
      if (data.vendor!.kind !== "keep") patch.vendor = vendorPatch(vendor);
      await updateDraft(draftId, patch, ctx.actor);
    } catch (e) {
      return localizeRequestError(e, ctx.locale);
    }
    go(draftId, "expense", ctx.locale);
  }

  const pending = await pendingFor(ctx, form);
  if (data.studentMemberId) pending.studentMemberId = data.studentMemberId;
  if (data.intent === "search") {
    await writePending(pending);
    go(null, "who", ctx.locale, data.query ? { q: data.query } : {});
  }
  let vendor: PendingVendor | null;
  try {
    vendor = await resolveChoice(ctx, data.vendor!, vendorSearchQueries(data), pending.vendor);
  } catch (e) {
    return localizeRequestError(e, ctx.locale);
  }
  if (!vendor) return requestFailure("validation_failed", t.who.chooseVendor, { vendor: t.who.chooseVendor });
  pending.vendor = vendor;
  await writePending(pending);
  go(null, "expense", ctx.locale);
}

/** Adds a student to the household (owner only), then returns to step 1 with the student chosen. */
export async function addStudentAction(_prev: unknown, form: FormData): Promise<Result<never>> {
  const ctx = await acting(form);
  if (isFailure(ctx)) return ctx;
  const t = ctx.t;
  const firstName = text(form, "firstName").trim();
  const lastName = text(form, "lastName").trim();
  const fields: Record<string, string> = {};
  if (!firstName) fields.firstName = t.errors.fields.firstName!;
  if (!lastName) fields.lastName = t.errors.fields.lastName!;
  if (Object.keys(fields).length > 0) return requestFailure("validation_failed", t.errors.title, fields);
  const draftId = draftIdOf(form);
  let memberId: string;
  try {
    memberId = (await addMember(ctx.household.id, { kind: "student", firstName, lastName, relationship: "self" }, ctx.actor)).id;
  } catch (e) {
    return localizeError(e, ctx.locale);
  }
  if (!draftId) {
    const pending = await pendingFor(ctx, form);
    pending.studentMemberId = memberId;
    await writePending(pending);
  }
  go(draftId, "who", ctx.locale);
}

/* ------------------------------------------------------------------------------------------ step 2 */

export async function expenseAction(_prev: unknown, form: FormData): Promise<Result<never>> {
  const ctx = await acting(form);
  if (isFailure(ctx)) return ctx;
  const parsed = parseExpenseForm(form, ctx.locale);
  if (!parsed.ok) {
    const values = Object.values(parsed.fields);
    return requestFailure("validation_failed", values.length === 1 ? values[0]! : ctx.t.errors.title, parsed.fields);
  }
  const draftId = draftIdOf(form);
  if (draftId) {
    try {
      await updateDraft(draftId, parsed.data, ctx.actor);
    } catch (e) {
      return localizeRequestError(e, ctx.locale);
    }
    go(draftId, "organization", ctx.locale);
  }
  const pending = await pendingFor(ctx, form);
  if (!pending.studentMemberId || !pending.vendor) go(null, "who", ctx.locale);
  pending.expense = parsed.data;
  await writePending(pending);
  go(null, "organization", ctx.locale);
}

/* ------------------------------------------------------------------------------------------ step 3 */

/** Saves the draft with the chosen organization (the organization is fixed from here on). */
export async function organizationAction(_prev: unknown, form: FormData): Promise<Result<never>> {
  const ctx = await acting(form);
  if (isFailure(ctx)) return ctx;
  const t = ctx.t;
  const existing = draftIdOf(form);
  if (existing) go(existing, "documents", ctx.locale);
  const sgoOrgId = text(form, "sgoOrgId").trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(sgoOrgId)) return requestFailure("validation_failed", t.organization.choose, { sgoOrgId: t.organization.choose });
  const pending = await pendingFor(ctx);
  if (!pending.studentMemberId || !pending.vendor) go(null, "who", ctx.locale);
  if (!pending.expense) go(null, "expense", ctx.locale);
  let draft: FamilyRequestView;
  try {
    draft = await createDraft(
      {
        householdId: ctx.household.id,
        studentMemberId: pending.studentMemberId,
        sgoOrgId,
        mode: pending.mode,
        vendor: vendorPatch(pending.vendor),
        ...pending.expense,
      },
      ctx.actor,
    );
  } catch (e) {
    return localizeRequestError(e, ctx.locale);
  }
  await clearPending();
  go(draft.id, "documents", ctx.locale);
}

/** The household's address (owner only), needed to know which organizations take its requests. */
export async function addressAction(_prev: unknown, form: FormData): Promise<Result<never>> {
  const ctx = await acting(form);
  if (isFailure(ctx)) return ctx;
  const parsed = parseAddressForm(form, ctx.locale);
  if (!parsed.ok) return requestFailure("validation_failed", ctx.t.errors.title, parsed.fields);
  try {
    await updateAddress(ctx.household.id, parsed.data, ctx.actor);
  } catch (e) {
    return localizeError(e, ctx.locale);
  }
  go(draftIdOf(form), "organization", ctx.locale);
}

/* ------------------------------------------------------------------------------------- files, income */

export async function removeDocumentAction(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const ctx = await familyForAction(locale);
  const draftId = draftIdOf(form);
  const back = text(form, "back") === "request" && draftId ? familyRequestHref(draftId, locale) : draftId ? stepHref(draftId, "documents", locale) : "/apply";
  if (!ctx || !draftId) redirect(back);
  let failed = false;
  try {
    await removeRequestDocument(draftId, text(form, "documentId"), ctx.actor);
  } catch {
    failed = true;
  }
  redirect(failed ? `${back}${back.includes("?") ? "&" : "?"}error=remove` : back);
}

/** Links or starts the request's income check (attachVerification), then shows the income step again. */
export async function incomeAction(_prev: unknown, form: FormData): Promise<Result<never>> {
  const ctx = await acting(form);
  if (isFailure(ctx)) return ctx;
  const draftId = draftIdOf(form);
  if (!draftId) go(null, "who", ctx.locale);
  try {
    await attachVerification(draftId, ctx.actor, { locale: ctx.locale });
  } catch (e) {
    return localizeRequestError(e, ctx.locale);
  }
  const back = text(form, "back") === "request";
  redirect(back ? familyRequestHref(draftId, ctx.locale) : stepHref(draftId, "income", ctx.locale));
}

/** The owner accepts the passport permission: the earlier result is reused for this request's income check. */
export async function reuseAction(_prev: unknown, form: FormData): Promise<Result<never>> {
  const ctx = await acting(form);
  if (isFailure(ctx)) return ctx;
  const draftId = draftIdOf(form);
  if (!draftId) go(null, "who", ctx.locale);
  const fields: Record<string, string> = {};
  if (!checked(form, "agree")) fields.agree = ctx.t.send.agreeRequired;
  if (!checked(form, "attest")) fields.attest = ctx.t.send.agreeRequired;
  if (Object.keys(fields).length > 0) return requestFailure("validation_failed", ctx.t.send.agreeRequired, fields);
  let outcome: "reused" | "fallback";
  try {
    const sha = text(form, "sha");
    outcome = (await confirmPassportReuse(draftId, { sourceVerificationId: text(form, "source"), attestsNothingChanged: true, locale: ctx.locale, shownSha256: /^[0-9a-f]{64}$/.test(sha) ? sha : null }, ctx.actor)).outcome;
  } catch (e) {
    return localizeError(e, ctx.locale);
  }
  go(draftId, "income", ctx.locale, { notice: outcome });
}

/* ------------------------------------------------------------------------------------------ send */

export async function sendAction(_prev: unknown, form: FormData): Promise<Result<never>> {
  const ctx = await acting(form);
  if (isFailure(ctx)) return ctx;
  const draftId = draftIdOf(form);
  if (!draftId) go(null, "who", ctx.locale);
  if (!checked(form, "agree")) return requestFailure("validation_failed", ctx.t.send.agreeRequired, { agree: ctx.t.send.agreeRequired });
  const sha = text(form, "sha");
  try {
    await submitRequest(draftId, { locale: ctx.locale, shownSha256: /^[0-9a-f]{64}$/.test(sha) ? sha : null }, ctx.actor);
  } catch (e) {
    return localizeRequestError(e, ctx.locale);
  }
  redirect(familyRequestHref(draftId, ctx.locale, { notice: "sent" }));
}

/** Forgets the unsaved steps on this device (nothing was sent) and starts again. */
export async function startOverAction(form: FormData): Promise<void> {
  await clearPending();
  redirect(stepHref(null, "who", localeOf(form)));
}

/* ------------------------------------------------------------------------------------ after sending */

export async function answerAction(_prev: unknown, form: FormData): Promise<Result<never>> {
  const ctx = await acting(form);
  if (isFailure(ctx)) return ctx;
  const draftId = draftIdOf(form);
  if (!draftId) return requestFailure("not_found", ctx.t.errors.notFound);
  const answer = text(form, "answer");
  if (answer.trim().length === 0) return requestFailure("validation_failed", ctx.t.request.answerRequired, { answer: ctx.t.request.answerRequired });
  try {
    await answerMoreInfo(draftId, { answer }, ctx.actor);
  } catch (e) {
    return localizeRequestError(e, ctx.locale);
  }
  redirect(familyRequestHref(draftId, ctx.locale, { notice: "answered" }));
}

export async function cancelAction(form: FormData): Promise<void> {
  const locale = localeOf(form);
  const ctx = await familyForAction(locale);
  const draftId = draftIdOf(form);
  if (!ctx || !draftId) redirect("/family");
  let ok = true;
  try {
    await cancelRequest(draftId, ctx.actor);
  } catch {
    ok = false;
  }
  redirect(familyRequestHref(draftId, locale, ok ? { notice: "canceled" } : { error: "cancel" }));
}
