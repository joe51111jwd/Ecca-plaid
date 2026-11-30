/**
 * Payments the SGO made from its own bank and records here (check, ACH or other). This is the real path today and
 * works in every mode: the platform holds no money and moves none. Recording settles the payment at once.
 */
import { z } from "zod";
import { getDb, schema, type DbOrTx } from "@/db/client";
import type { DisbursementMethod, DuplicateCheckConfirmation } from "@/db/schema";
import { centralDateString, now } from "@/lib/clock";
import { sha256Hex } from "@/lib/crypto";
import { conflict, invalid } from "@/lib/errors";
import { newId } from "@/lib/ids";
import { audit } from "@/server/audit";
import { findDuplicateSignals, loadSgoRequest, unacknowledgedDuplicates, MAX_REQUEST_CENTS, recordRequestEvent, requireSgoStaff, type RequestRow, type RequestSgoActor } from "@/server/requests";
import { putObject, validateUpload } from "@/server/storage";
import { charLength, hasUnsafeChars } from "@/server/vendors";
import { activeDisbursement, feeTermsNow, payableVendor, settleDisbursement, toDisbursementView, type DisbursementView } from "./internal";
import { DISBURSEMENT_TEXT_LIMITS, DUPLICATE_CHECK_STATEMENT, PAYMENT_ROLE } from "./policy";

function validationError(error: z.ZodError, message: string): never {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[issue.path.join(".") || "input"] ??= issue.message;
  throw invalid(message, { fields });
}

const text = (label: string, min: number, max: number) =>
  z
    .string({ error: `Enter the ${label}.` })
    .refine((v) => !hasUnsafeChars(v.replace(/[\t\r\n]/g, " ")), `The ${label} contains characters that are not allowed.`)
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .refine((v) => charLength(v) >= min, `Enter the ${label}.`)
    .refine((v) => charLength(v) <= max, `Keep the ${label} to ${max} characters.`);

const isoDay = z.string({ error: "Enter the date as YYYY-MM-DD." }).refine((v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return !!m && new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).toISOString().slice(0, 10) === v;
}, "Enter the date as YYYY-MM-DD.");

const METHOD: Readonly<Record<"check" | "ach" | "other", DisbursementMethod>> = Object.freeze({ check: "recorded_check", ach: "recorded_ach", other: "recorded_other" });

const recordSchema = z.strictObject({
  method: z.enum(["check", "ach", "other"], { error: "Choose check, ACH or other." }),
  reference: text("check number or payment reference", DISBURSEMENT_TEXT_LIMITS.externalReference.min, DISBURSEMENT_TEXT_LIMITS.externalReference.max),
  paidOn: isoDay,
  amountCents: z.number({ error: "Enter the amount in whole cents." }).int("Enter the amount in whole cents.").positive("The amount must be more than zero.").max(MAX_REQUEST_CENTS),
  proofDocument: z.strictObject({ bytes: z.custom<Uint8Array>((v) => v instanceof Uint8Array, "Choose a file."), filename: z.string(), contentType: z.string() }).optional(),
  /** Required for a reimbursement (01-rules.md F6): the staff member confirms DUPLICATE_CHECK_STATEMENT. */
  duplicateCheck: z.strictObject({ confirmed: z.literal(true, { error: "Confirm the duplicate check." }), note: z.string().max(DISBURSEMENT_TEXT_LIMITS.duplicateNote.max).optional() }).optional(),
});

export type RecordExternalPaymentInput = z.input<typeof recordSchema>;

/**
 * The reimbursement guard (01-rules.md F6): a receipt accepted for at least the amount, the duplicate check confirmed
 * by the staff member (a recorded statement), and no duplicate signal that was not acknowledged at approval.
 */
async function reimbursementGuard(tx: DbOrTx, r: RequestRow, amountCents: number, input: z.output<typeof recordSchema>, userId: string): Promise<DuplicateCheckConfirmation> {
  if (r.receiptAcceptedCents < amountCents) {
    throw conflict("A reimbursement needs a receipt, accepted for at least the amount, that shows both the payment and that the expense qualifies.", { reason: "receipt_required", acceptedCents: r.receiptAcceptedCents });
  }
  if (!input.duplicateCheck) throw conflict("Confirm that you ran your duplicate check before recording a reimbursement.", { reason: "duplicate_check_required", statement: DUPLICATE_CHECK_STATEMENT.text });
  const signals = await findDuplicateSignals(tx, r);
  const unresolved = unacknowledgedDuplicates(signals, r.duplicateAcknowledgement);
  if (unresolved.length > 0) {
    throw conflict("A possible duplicate appeared that was not acknowledged at approval. Resolve it before reimbursing (withdraw the approval if the expense was already paid).", { reason: "duplicates_unresolved", codes: unresolved });
  }
  const note = input.duplicateCheck.note?.replace(/\s+/g, " ").trim() || null;
  return {
    statement: DUPLICATE_CHECK_STATEMENT.text,
    version: DUPLICATE_CHECK_STATEMENT.version,
    sha256: sha256Hex(DUPLICATE_CHECK_STATEMENT.text),
    codes: signals.codes,
    note,
    by: userId,
    at: now().toISOString(),
  };
}

/**
 * Records a payment the SGO made from its own bank: check, ACH or other, its reference, the day it was paid, the
 * amount (no more than approved) and an optional proof file (PDF or image). Works in every mode. The request becomes
 * paid at once (and closes when nothing more is needed). A reviewer or above. Refused: a request that is not
 * approved, a wallet_card approval (that route pays by card), a payment already in progress or made, a blocked vendor,
 * and a reimbursement without the F6 guard (reimbursementGuard). Audited as "disbursement.record".
 */
export async function recordExternalPayment(sgoOrgId: string, requestId: string, input: RecordExternalPaymentInput, actor: RequestSgoActor, dbOrTx?: DbOrTx): Promise<DisbursementView> {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) validationError(parsed.error, "Check the payment details.");
  const data = parsed.data;
  if (data.paidOn > centralDateString(now())) throw invalid("The day paid cannot be in the future.", { fields: { paidOn: "In the future." } });
  const proof = data.proofDocument ? validateUpload({ bytes: data.proofDocument.bytes, contentType: data.proofDocument.contentType, filename: data.proofDocument.filename }) : null;
  const db = dbOrTx ?? (await getDb());
  return db.transaction(async (tx) => {
    const user = await requireSgoStaff(tx, sgoOrgId, actor, PAYMENT_ROLE);
    const r = await loadSgoRequest(tx, sgoOrgId, actor.mode, requestId, { forUpdate: true });
    if (r.status !== "approved" || !r.route || r.approvedAmountCents === null) throw conflict("Only an approved request can be paid.", { reason: "not_approved", status: r.status });
    if (r.route === "wallet_card") throw conflict("This request was approved for the wallet card. Pay it with a single-use card, or withdraw the approval and approve another route.", { reason: "route_mismatch" });
    if (data.amountCents > r.approvedAmountCents) throw invalid("The payment cannot be more than the approved amount.", { fields: { amountCents: "More than approved." } });
    if (await activeDisbursement(tx, r.id)) throw conflict("A payment for this request is already in progress or made.", { reason: "payment_exists" });
    const vendor = await payableVendor(tx, sgoOrgId, r);
    const duplicateCheck = r.route === "family_reimbursement" ? await reimbursementGuard(tx, r, data.amountCents, data, user.id) : null;

    const at = now();
    let proofDocumentId: string | null = null;
    if (proof && data.proofDocument) {
      const object = await putObject({ bytes: data.proofDocument.bytes, contentType: proof.contentType, purpose: "request_document", filename: proof.filename, orgId: sgoOrgId, householdId: r.householdId }, tx);
      const [doc] = await tx
        .insert(schema.requestDocuments)
        .values({
          id: newId("requestDocument"),
          requestId: r.id,
          householdId: r.householdId,
          kind: "payment_proof",
          objectId: object.id,
          sha256: object.sha256,
          filename: object.filename ?? proof.filename,
          contentType: proof.contentType,
          size: data.proofDocument.bytes.byteLength,
          uploadedByType: "sgo",
          uploadedByUserId: user.id,
          createdAt: at,
        })
        .returning();
      proofDocumentId = doc.id;
    }
    const terms = await feeTermsNow(tx);
    const [created] = await tx
      .insert(schema.disbursements)
      .values({
        id: newId("disbursement"),
        mode: r.mode,
        sgoOrgId,
        requestId: r.id,
        awardId: r.awardId,
        vendorId: vendor.id,
        route: r.route,
        method: METHOD[data.method],
        status: "pending",
        amountCents: data.amountCents,
        provider: "recorded",
        externalReference: data.reference,
        paidOn: data.paidOn,
        proofDocumentId,
        feeStructure: terms.feeStructure,
        sgoFeeBps: terms.sgoFeeBps,
        duplicateCheck,
        createdBy: user.id,
        createdAt: at,
        updatedAt: at,
      })
      .returning();
    const ctx = { actor: { type: "user" as const, id: user.id }, auditActor: { type: "user" as const, id: user.id }, request: actor.request ?? null };
    await recordRequestEvent(tx, r.id, "payment.recorded", ctx.actor, { disbursementId: created.id, method: created.method, amountCents: data.amountCents, paidOn: data.paidOn, ...(duplicateCheck ? { duplicateCheckSha256: duplicateCheck.sha256 } : {}) });
    await audit(
      {
        actor: ctx.auditActor,
        orgId: sgoOrgId,
        action: "disbursement.record",
        target: { type: "disbursement", id: created.id },
        metadata: { requestId: r.id, method: created.method, amountCents: data.amountCents, paidOn: data.paidOn, reference: data.reference, proofDocumentId, duplicateCheck: duplicateCheck ? { version: duplicateCheck.version, codes: duplicateCheck.codes } : null, mode: actor.mode },
        request: actor.request ?? null,
      },
      tx,
    );
    const { disbursement } = await settleDisbursement(tx, created.id, data.amountCents, ctx);
    return toDisbursementView(disbursement);
  });
}
