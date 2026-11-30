import { describe, expect, it } from "vitest";
import { invalid, conflict, notFound, AppError } from "@/lib/errors";
import { requestCopy } from "./copy";
import { localizeRequestError } from "./errors";
import { parseExpenseForm, parseReceiptAmount, parseWhoForm, vendorSearchQueries } from "./forms";

function form(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

describe("step 1 form", () => {
  it("search saves the student only and never validates the new-vendor fields", () => {
    expect(parseWhoForm(form({ intent: "search", q: "  Bright   Minds ", studentMemberId: "hm_1", vendorChoice: "new", vendorName: "" }), "en")).toEqual({ ok: true, data: { intent: "search", query: "Bright Minds", shownQuery: "", studentMemberId: "hm_1", vendor: null } });
  });

  it("continue needs a student and a provider", () => {
    const r = parseWhoForm(form({}), "es");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.fields).toEqual({ studentMemberId: requestCopy("es").who.chooseStudent, vendor: requestCopy("es").who.chooseVendor });
  });

  it("reads a picked vendor id, refusing ids with odd characters", () => {
    expect(parseWhoForm(form({ studentMemberId: "hm_1", vendorChoice: "vnd_abc" }), "en")).toMatchObject({ ok: true, data: { vendor: { kind: "picked", vendorId: "vnd_abc" } } });
    expect(parseWhoForm(form({ studentMemberId: "hm_1", vendorChoice: "vnd_abc'; --" }), "en").ok).toBe(false);
    expect(parseWhoForm(form({ studentMemberId: "hm_1", vendorChoice: "keep" }), "en")).toMatchObject({ ok: true, data: { vendor: { kind: "keep" } } });
  });

  it("checks a picked vendor against the search that showed it, even after the search box was edited or cleared", () => {
    // Regression: the vendor was looked up only with the box's current text, so a family who searched "Bright",
    // picked a verified result, then cleared the box was told to choose a provider.
    const r = parseWhoForm(form({ studentMemberId: "hm_1", vendorChoice: "vnd_abc", q: "", shownQ: "  Bright  " }), "en");
    expect(r).toMatchObject({ ok: true, data: { query: "", shownQuery: "Bright" } });
    if (r.ok) expect(vendorSearchQueries(r.data)).toEqual(["Bright", ""]);
    expect(vendorSearchQueries({ query: "Bright", shownQuery: "Bright" })).toEqual(["Bright"]);
    expect(vendorSearchQueries({ query: "Other", shownQuery: "" })).toEqual(["", "Other"]);
    expect(vendorSearchQueries({ query: "Bright", shownQuery: "Bri\u202eght" })).toEqual(["Bright"]);
  });

  it("validates and normalizes a new vendor (website parsed, never fetched; email lower-cased)", () => {
    const ok = parseWhoForm(form({ studentMemberId: "hm_1", vendorChoice: "new", vendorName: "  Sun   School ", vendorKind: "school", vendorWebsite: "Sun-School.example.org", vendorEmail: "Office@Sun-School.example.org" }), "en");
    expect(ok).toMatchObject({ ok: true, data: { vendor: { kind: "new", name: "Sun School", vendorKind: "school", website: "https://sun-school.example.org/", contactEmail: "office@sun-school.example.org" } } });
    const bad = parseWhoForm(form({ studentMemberId: "hm_1", vendorChoice: "new", vendorName: "x", vendorKind: "bank", vendorWebsite: "http://10.0.0.1", vendorEmail: "nope" }), "en");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.fields).sort()).toEqual(["vendor.contactEmail", "vendor.kind", "vendor.name", "vendor.website"]);
    expect(parseWhoForm(form({ studentMemberId: "hm_1", vendorChoice: "new", vendorName: "Evil‮Name", vendorKind: "other" }), "en").ok).toBe(false);
  });
});

describe("step 2 form", () => {
  const good = { category: "tuition", description: "  SYNTHETIC:  spring\r\n\r\n\r\n\r\ntuition ", amountCents: "125000", servicePeriodStart: "2027-01-11", servicePeriodEnd: "2027-05-21", vendorReference: " INV  1 ", alreadyPaid: "1" };

  it("reads a complete expense, cleaning the text", () => {
    expect(parseExpenseForm(form(good), "en")).toEqual({
      ok: true,
      data: { category: "tuition", description: "SYNTHETIC: spring\n\ntuition", amountCents: 125_000, servicePeriodStart: "2027-01-11", servicePeriodEnd: "2027-05-21", vendorReference: "INV 1", alreadyPaid: true, chargedByStudentSchool: false },
    });
  });

  it("refuses invented categories, zero, negative, fractional and huge amounts", () => {
    for (const patch of [{ category: "camp" }, { amountCents: "0" }, { amountCents: "-5" }, { amountCents: "12.5" }, { amountCents: "10000001" }, { amountCents: "" }]) {
      const r = parseExpenseForm(form({ ...good, ...patch }), "en");
      expect(r.ok, JSON.stringify(patch)).toBe(false);
    }
  });

  it("checks the dates: real days, end after start, start needed with an end, at most two years", () => {
    const fields = (patch: Record<string, string>) => {
      const r = parseExpenseForm(form({ ...good, ...patch }), "en");
      return r.ok ? {} : r.fields;
    };
    expect(fields({ servicePeriodStart: "2027-02-30" })).toHaveProperty("servicePeriodStart");
    expect(fields({ servicePeriodEnd: "2027-01-01" })).toHaveProperty("servicePeriodEnd");
    expect(fields({ servicePeriodStart: "" })).toHaveProperty("servicePeriodStart");
    expect(fields({ servicePeriodEnd: "2030-01-01" })).toHaveProperty("servicePeriodEnd");
    expect(parseExpenseForm(form({ ...good, servicePeriodStart: "", servicePeriodEnd: "" }), "en").ok).toBe(true);
  });

  it("refuses too-short or too-long descriptions and references", () => {
    expect(parseExpenseForm(form({ ...good, description: "ab" }), "en").ok).toBe(false);
    expect(parseExpenseForm(form({ ...good, description: "a".repeat(1001) }), "en").ok).toBe(false);
    expect(parseExpenseForm(form({ ...good, vendorReference: "r".repeat(101) }), "en").ok).toBe(false);
  });

  it("reads receipt amounts", () => {
    expect(parseReceiptAmount(form({ amountCents: "9000" }), "en")).toEqual({ ok: true, data: 9000 });
    expect(parseReceiptAmount(form({ amountCents: "0" }), "es").ok).toBe(false);
  });
});

describe("service errors in the family's language", () => {
  it("maps known reasons and never shows English on a Spanish screen", () => {
    const es = requestCopy("es").errors;
    expect(localizeRequestError(conflict("x", { reason: "vendor_blocked" }), "es").error.message).toBe(es.vendorBlocked);
    expect(localizeRequestError(conflict("x", { reason: "no_price_document" }), "es").error.message).toBe(es.noPriceDocument);
    expect(localizeRequestError(notFound("Organization"), "es").error).toMatchObject({ message: es.orgUnavailable, fields: { sgoOrgId: es.fields.sgoOrgId } });
    expect(localizeRequestError(new AppError("forbidden", "Only the adult in charge"), "es").error.message).toBe(es.ownerOnly);
    const unknownField = localizeRequestError(invalid("Check the request.", { fields: { strange: "Some English text" } }), "es");
    expect(unknownField.error.fields).toEqual({ strange: es.generic });
    expect(localizeRequestError(invalid("x", { fields: { strange: "Some English text" } }), "en").error.fields).toEqual({ strange: "Some English text" });
    expect(localizeRequestError(invalid("This organization does not take requests for this kind of expense.", { fields: { category: "Not accepted." } }), "en").error.message).toBe(requestCopy("en").errors.categoryNotAccepted);
  });

  it("hides unexpected errors behind the generic sentence", () => {
    const spy = console.error;
    console.error = () => undefined;
    try {
      expect(localizeRequestError(new Error("SELECT secret FROM households"), "en").error).toEqual({ code: "internal", message: requestCopy("en").errors.generic });
    } finally {
      console.error = spy;
    }
  });
});
