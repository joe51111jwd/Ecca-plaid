/** Reading the request screens' forms. Every value here is SYNTHETIC. */
import { describe, expect, it } from "vitest";
import { AppError, conflict, invalid } from "@/lib/errors";
import {
  acceptReceiptFromForm,
  approveFromForm,
  mergeVendorsFromForm,
  payLinkFromForm,
  readAmount,
  recordPaymentFromForm,
  refundFromForm,
  requestFeesFromForm,
  requestPolicyFromForm,
  sgoReceiptFromForm,
  simulateChargeFromForm,
  vendorApprovalFromForm,
  vendorStatusFromForm,
  withFieldNames,
} from "./forms";

function fd(entries: Record<string, string | string[] | File>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    if (v instanceof File) f.append(k, v);
    else for (const item of Array.isArray(v) ? v : [v]) f.append(k, item);
  }
  return f;
}

function fieldsOf(fn: () => unknown): Record<string, string> {
  try {
    fn();
  } catch (e) {
    if (e instanceof AppError) return ((e.details as { fields?: Record<string, string> })?.fields ?? {}) as Record<string, string>;
    throw e;
  }
  throw new Error("expected an error");
}

async function fieldsOfAsync(p: Promise<unknown>): Promise<Record<string, string>> {
  try {
    await p;
  } catch (e) {
    if (e instanceof AppError) return ((e.details as { fields?: Record<string, string> })?.fields ?? {}) as Record<string, string>;
    throw e;
  }
  throw new Error("expected an error");
}

const CAPS = { sgoFeeMaxBps: 250, vendorInstantMaxBps: 125 };

describe("amounts", () => {
  it("reads dollars as whole cents, more than zero", () => {
    expect(readAmount(fd({ amount: "$1,250.50" }), "amount", "the amount")).toBe(125_050);
    expect(fieldsOf(() => readAmount(fd({ amount: "" }), "amount", "the amount"))).toEqual({ amount: "Enter the amount." });
    expect(Object.keys(fieldsOf(() => readAmount(fd({ amount: "12.345" }), "amount", "the amount")))).toEqual(["amount"]);
    expect(Object.keys(fieldsOf(() => readAmount(fd({ amount: "-5" }), "amount", "the amount")))).toEqual(["amount"]);
    expect(fieldsOf(() => readAmount(fd({ amount: "0" }), "amount", "the amount"))).toEqual({ amount: "More than zero." });
  });
});

describe("approveFromForm", () => {
  const good = { requestId: "pr_1", amount: "1,000", route: "vendor_direct", remindersRead: "on" };

  it("reads the approval with the optional override and acknowledgements", () => {
    expect(approveFromForm(fd(good))).toEqual({ requestId: "pr_1", amountCents: 100_000, route: "vendor_direct", notes: null });
    expect(approveFromForm(fd({ ...good, chargedBySchool: "yes", duplicateNote: "SYNTHETIC: different term", relatedPartyNote: "SYNTHETIC: checked", notes: "note" }))).toEqual({
      requestId: "pr_1",
      amountCents: 100_000,
      route: "vendor_direct",
      notes: "note",
      chargedByStudentSchool: true,
      acknowledgeDuplicates: { note: "SYNTHETIC: different term" },
      acknowledgeRelatedParty: { note: "SYNTHETIC: checked" },
    });
    expect(approveFromForm(fd({ ...good, chargedBySchool: "no" })).chargedByStudentSchool).toBe(false);
    expect(approveFromForm(fd({ ...good, chargedBySchool: "family" })).chargedByStudentSchool).toBeUndefined();
  });

  it("refuses a missing request, an unknown route, unread reminders and a tampered override", () => {
    expect(Object.keys(fieldsOf(() => approveFromForm(fd({ ...good, requestId: "" }))))).toEqual(["requestId"]);
    expect(Object.keys(fieldsOf(() => approveFromForm(fd({ ...good, requestId: "pr_1; drop" }))))).toEqual(["requestId"]);
    expect(Object.keys(fieldsOf(() => approveFromForm(fd({ ...good, route: "cash_to_family" }))))).toEqual(["route"]);
    expect(Object.keys(fieldsOf(() => approveFromForm(fd({ ...good, remindersRead: "" }))))).toEqual(["remindersRead"]);
    expect(Object.keys(fieldsOf(() => approveFromForm(fd({ ...good, chargedBySchool: "maybe" }))))).toEqual(["chargedBySchool"]);
  });
});

describe("payment forms", () => {
  it("a payment link defaults to the approved amount and the vendor's email on file", () => {
    expect(payLinkFromForm(fd({ requestId: "pr_1" }))).toEqual({ requestId: "pr_1" });
    expect(payLinkFromForm(fd({ requestId: "pr_1", amount: "500", sendTo: "billing@example.org" }))).toEqual({ requestId: "pr_1", amountCents: 50_000, sendTo: "billing@example.org" });
  });

  it("a recorded payment carries the proof file and, for a reimbursement, the duplicate check", async () => {
    const proof = new File([new Uint8Array([37, 80, 68, 70])], "check.pdf", { type: "application/pdf" });
    const out = await recordPaymentFromForm(fd({ requestId: "pr_1", method: "ach", reference: "TRACE-1", paidOn: "2026-11-30", amount: "1000", proof, duplicateCheck: "on", duplicateNote: "checked" }));
    expect(out.input).toMatchObject({ method: "ach", reference: "TRACE-1", paidOn: "2026-11-30", amountCents: 100_000, duplicateCheck: { confirmed: true, note: "checked" } });
    expect(out.input.proofDocument).toMatchObject({ filename: "check.pdf", contentType: "application/pdf" });
    expect(Array.from(out.input.proofDocument!.bytes)).toEqual([37, 80, 68, 70]);
    const noProof = await recordPaymentFromForm(fd({ requestId: "pr_1", method: "check", reference: "101", paidOn: "2026-11-30", amount: "10", proof: new File([], "", { type: "application/octet-stream" }) }));
    expect(noProof.input.proofDocument).toBeUndefined();
    expect(noProof.input.duplicateCheck).toBeUndefined();
    expect(Object.keys(await fieldsOfAsync(recordPaymentFromForm(fd({ requestId: "pr_1", method: "cash", reference: "1", paidOn: "2026-11-30", amount: "10" }))))).toEqual(["method"]);
    expect(Object.keys(await fieldsOfAsync(recordPaymentFromForm(fd({ requestId: "pr_1", method: "check", reference: "1", paidOn: "2026-02-30", amount: "10" }))))).toEqual(["paidOn"]);
  });

  it("a simulated charge may name another merchant and amount", () => {
    expect(simulateChargeFromForm(fd({ disbursementId: "dsb_1" }))).toEqual({ disbursementId: "dsb_1" });
    expect(simulateChargeFromForm(fd({ disbursementId: "dsb_1", amount: "10", merchantName: "Other Shop" }))).toEqual({ disbursementId: "dsb_1", amountCents: 1_000, merchantName: "Other Shop" });
  });
});

describe("receipts, returns and vendors", () => {
  it("reads receipt decisions, uploads and returns", async () => {
    expect(acceptReceiptFromForm(fd({ requestId: "pr_1", receiptId: "rcp_1", amount: "99.99" }))).toEqual({ requestId: "pr_1", receiptId: "rcp_1", receiptAmountCents: 9_999 });
    expect(Object.keys(fieldsOf(() => acceptReceiptFromForm(fd({ requestId: "pr_1", amount: "1" }))))).toEqual(["receiptId"]);
    expect(Object.keys(await fieldsOfAsync(sgoReceiptFromForm(fd({ requestId: "pr_1", amount: "1" }))))).toEqual(["file"]);
    const file = new File([new Uint8Array([1])], "r.png", { type: "image/png" });
    expect((await sgoReceiptFromForm(fd({ requestId: "pr_1", amount: "1", file }))).input).toMatchObject({ filename: "r.png", contentType: "image/png", amountCents: 100 });
    expect(refundFromForm(fd({ requestId: "pr_1", amount: "50", reference: "DEP-1", receivedOn: "2026-11-30" }))).toEqual({ requestId: "pr_1", input: { amountCents: 5_000, reference: "DEP-1", receivedOn: "2026-11-30" } });
  });

  it("reads a vendor decision and refuses an unknown one", () => {
    expect(vendorApprovalFromForm(fd({ vendorId: "vnd_1", status: "pre_approved", basis: "SYNTHETIC: registry" }))).toEqual({ vendorId: "vnd_1", status: "pre_approved", basis: "SYNTHETIC: registry" });
    expect(Object.keys(fieldsOf(() => vendorApprovalFromForm(fd({ vendorId: "vnd_1", status: "approved", basis: "x" }))))).toEqual(["status"]);
  });
});

describe("request settings", () => {
  it("reads on/off, the note, the window and the categories", () => {
    expect(requestPolicyFromForm(fd({ acceptsRequests: "on", requestNote: "SYNTHETIC note", receiptWindowDays: "45", categoryScope: "some", categories: ["tuition", "books"] }))).toEqual({
      acceptsRequests: true,
      requestNote: "SYNTHETIC note",
      receiptWindowDays: 45,
      allowedCategories: ["tuition", "books"],
    });
    expect(requestPolicyFromForm(fd({ categoryScope: "all", categories: ["tuition"] }))).toEqual({ acceptsRequests: false, requestNote: null, receiptWindowDays: null, allowedCategories: null });
  });

  it("refuses a fractional window, an unknown category and an empty selection", () => {
    expect(Object.keys(fieldsOf(() => requestPolicyFromForm(fd({ categoryScope: "all", receiptWindowDays: "1.5" }))))).toEqual(["receiptWindowDays"]);
    expect(Object.keys(fieldsOf(() => requestPolicyFromForm(fd({ categoryScope: "some", categories: ["summer_camp"] }))))).toEqual(["categories"]);
    expect(Object.keys(fieldsOf(() => requestPolicyFromForm(fd({ categoryScope: "some" }))))).toEqual(["categories"]);
    expect(Object.keys(fieldsOf(() => requestPolicyFromForm(fd({}))))).toEqual(["categoryScope"]);
  });
});

describe("admin forms", () => {
  it("reads a status change and a merge, refusing a merge into itself", () => {
    expect(vendorStatusFromForm(fd({ vendorId: "vnd_1", status: "blocked", note: "SYNTHETIC: fraud report" }))).toEqual({ vendorId: "vnd_1", status: "blocked", note: "SYNTHETIC: fraud report" });
    expect(Object.keys(fieldsOf(() => vendorStatusFromForm(fd({ vendorId: "vnd_1", status: "deleted", note: "x" }))))).toEqual(["status"]);
    expect(mergeVendorsFromForm(fd({ duplicateId: "vnd_1", survivorId: "vnd_2", note: "same school" }))).toEqual({ duplicateId: "vnd_1", survivorId: "vnd_2", note: "same school" });
    expect(Object.keys(fieldsOf(() => mergeVendorsFromForm(fd({ duplicateId: "vnd_1", survivorId: "vnd_1", note: "x" }))))).toEqual(["survivorId"]);
    expect(Object.keys(fieldsOf(() => mergeVendorsFromForm(fd({ duplicateId: "vnd_1", survivorId: "", note: "x" }))))).toEqual(["survivorId"]);
  });

  it("keeps the request fee at none without a memo and requires the memo, its date and a rate for anything else", () => {
    expect(requestFeesFromForm(fd({ active: "none", sgoFeePercent: "", vendorInstantPercent: "", counselMemoRef: "", approvedOn: "" }), "2026-11-30", CAPS)).toEqual({
      active: "none",
      sgoFeeBps: 0,
      vendorInstantPayoutBps: 0,
      counselMemoRef: null,
      approvedAt: null,
    });
    const missing = fieldsOf(() => requestFeesFromForm(fd({ active: "sgo_invoiced", sgoFeePercent: "", vendorInstantPercent: "", counselMemoRef: "", approvedOn: "" }), "2026-11-30", CAPS));
    expect(Object.keys(missing).sort()).toEqual(["approvedOn", "counselMemoRef", "sgoFeePercent"]);
    expect(Object.keys(fieldsOf(() => requestFeesFromForm(fd({ active: "vendor_instant_payout", sgoFeePercent: "", vendorInstantPercent: "", counselMemoRef: "MEMO-1", approvedOn: "2026-11-01" }), "2026-11-30", CAPS)))).toEqual(["vendorInstantPercent"]);
    expect(Object.keys(fieldsOf(() => requestFeesFromForm(fd({ active: "sgo_invoiced", sgoFeePercent: "2.6", vendorInstantPercent: "", counselMemoRef: "MEMO-1", approvedOn: "2026-11-01" }), "2026-11-30", CAPS)))).toEqual(["sgoFeePercent"]);
    expect(Object.keys(fieldsOf(() => requestFeesFromForm(fd({ active: "sgo_invoiced", sgoFeePercent: "1", vendorInstantPercent: "", counselMemoRef: "MEMO-1", approvedOn: "2026-12-01" }), "2026-11-30", CAPS)))).toEqual(["approvedOn"]);
    expect(Object.keys(fieldsOf(() => requestFeesFromForm(fd({ active: "family_fee", sgoFeePercent: "", vendorInstantPercent: "", counselMemoRef: "", approvedOn: "" }), "2026-11-30", CAPS)))).toEqual(["active"]);
    expect(requestFeesFromForm(fd({ active: "sgo_invoiced", sgoFeePercent: "1.25", vendorInstantPercent: "", counselMemoRef: "MEMO-1", approvedOn: "2026-11-01" }), "2026-11-30", CAPS)).toEqual({
      active: "sgo_invoiced",
      sgoFeeBps: 125,
      vendorInstantPayoutBps: 0,
      counselMemoRef: "MEMO-1",
      approvedAt: "2026-11-01T00:00:00.000Z",
    });
  });
});

describe("withFieldNames", () => {
  it("renames a service's field keys to the form's control names and passes everything else through", async () => {
    const renamed = await withFieldNames(Promise.reject(invalid("Check.", { fields: { amountCents: "Too much.", other: "x" }, extra: 1 })), { amountCents: "amount" }).catch((e: AppError) => e);
    expect(renamed).toBeInstanceOf(AppError);
    expect(renamed.code).toBe("validation_failed");
    expect(renamed.details).toEqual({ fields: { amount: "Too much.", other: "x" }, extra: 1 });
    const c = conflict("No.", { reason: "x" });
    await expect(withFieldNames(Promise.reject(c), { amountCents: "amount" })).rejects.toBe(c);
    await expect(withFieldNames(Promise.resolve(5), {})).resolves.toBe(5);
  });
});
