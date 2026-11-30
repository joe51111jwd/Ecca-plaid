import { describe, expect, it } from "vitest";
import { renderConsent } from "@/server/consents";
import { parseAcceptForm, parseDisputeForm } from "./forms";
import { splitStatements } from "./statements";

const vars = { organizationName: "Synthetic Fund", vendorName: "Synthetic Tutoring Co", studentName: "Riley Sample", amountUsd: "$1,250.00", reference: "INV-1" };

function form(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

const full = { notRelated: "1", amountIsStudentCost: "1", returnsExcess: "1", authority: "1", legalName: "Synthetic Tutoring Co LLC", contactName: "Sam Synthetic", contactEmail: "sam@synthetic.example.com" };

describe("vendor statements", () => {
  it("splits the real statements (both languages) into intro, the three statements and the rest", () => {
    for (const locale of ["en", "es"] as const) {
      const r = renderConsent("vendor_payment_terms", locale, vars);
      const split = splitStatements(r.paragraphs);
      expect(split, locale).not.toBeNull();
      expect(split!.statements.map((s) => s.key)).toEqual(["notRelated", "amountIsStudentCost", "returnsExcess"]);
      expect(split!.intro).toHaveLength(2);
      expect(split!.outro).toHaveLength(1);
      // Nothing is lost or reworded: the pieces are the shown words.
      expect([...split!.intro, ...split!.statements.map((s, i) => `${i + 1}. ${s.text}`), ...split!.outro]).toEqual(r.paragraphs);
    }
  });

  it("refuses wording without exactly three numbered statements in order", () => {
    expect(splitStatements(["Intro", "1. One", "2. Two"])).toBeNull();
    expect(splitStatements(["1. One", "3. Three", "2. Two"])).toBeNull();
    expect(splitStatements([])).toBeNull();
  });
});

describe("vendor forms", () => {
  it("accepts a complete standard payout", () => {
    const r = parseAcceptForm(form({ ...full, sha: "a".repeat(64), speed: "standard" }), "en");
    expect(r).toMatchObject({ ok: true, data: { payout: { speed: "standard" }, shownSha256: "a".repeat(64), statements: { notRelated: true, amountIsStudentCost: true, returnsExcess: true } } });
  });

  it("needs every statement, the authority box and the contact", () => {
    const r = parseAcceptForm(form({}), "es");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.fields).sort()).toEqual(["amountIsStudentCost", "authority", "contactEmail", "contactName", "legalName", "notRelated", "returnsExcess"]);
    const missingOne = parseAcceptForm(form({ ...full, returnsExcess: "" }), "en");
    expect(missingOne.ok).toBe(false);
  });

  it("takes the instant payout only with its own tick and the fee shown", () => {
    expect(parseAcceptForm(form({ ...full, speed: "instant", instantFeeCents: "1250" }), "en").ok).toBe(false);
    expect(parseAcceptForm(form({ ...full, speed: "instant", instantAgree: "1", instantFeeCents: "abc" }), "en").ok).toBe(false);
    expect(parseAcceptForm(form({ ...full, speed: "instant", instantAgree: "1", instantFeeCents: "1250", instantSha: "b".repeat(64) }), "en")).toMatchObject({ ok: true, data: { payout: { speed: "instant", instantFeeCents: 1250, instantShownSha256: "b".repeat(64) } } });
  });

  it("ignores a malformed hash instead of sending it", () => {
    const r = parseAcceptForm(form({ ...full, sha: "not-a-hash" }), "en");
    expect(r.ok && r.data.shownSha256).toBeUndefined();
  });

  it("reads the dispute answer", () => {
    expect(parseDisputeForm(form({ code: "not_ours" }))).toEqual({ code: "not_ours" });
    expect(parseDisputeForm(form({ code: "amount_wrong", note: " too high " }))).toEqual({ code: "amount_wrong", note: "too high" });
    expect(parseDisputeForm(form({ code: "refund" }))).toBeNull();
  });
});
