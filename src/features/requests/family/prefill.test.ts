import { describe, expect, it } from "vitest";
import { hasPrefill, parsePrefill, prefillQuery, PREFILL_RAW_MAX } from "./prefill";

describe("parsePrefill (untrusted deep-link values)", () => {
  it("reads every supported value, cleaned and normalized", () => {
    const { values, dropped } = parsePrefill({ vendor: "  Bright   Minds Tutoring ", url: "Bright-Minds.example.org/fees", amount: "$1,250.50", ref: " INV-42 ", sgo: "org_AbC123xyz456def789ghiJ" });
    expect(dropped).toEqual([]);
    expect(values).toEqual({ vendor: "Bright Minds Tutoring", url: "https://bright-minds.example.org/fees", host: "bright-minds.example.org", amountCents: 125_050, ref: "INV-42", sgo: "org_AbC123xyz456def789ghiJ" });
    expect(hasPrefill(values)).toBe(true);
  });

  it("ignores absent and blank values without reporting them", () => {
    expect(parsePrefill({})).toEqual({ values: {}, dropped: [] });
    expect(parsePrefill({ vendor: "   ", amount: "" })).toEqual({ values: {}, dropped: [] });
    expect(hasPrefill({})).toBe(false);
  });

  it("takes the first of repeated values and reads URLSearchParams too", () => {
    expect(parsePrefill({ vendor: ["First Vendor", "Second"] }).values.vendor).toBe("First Vendor");
    expect(parsePrefill(new URLSearchParams("amount=40&ref=A1")).values).toEqual({ amountCents: 4000, ref: "A1" });
  });

  it("drops hostile or malformed values and says which", () => {
    const { values, dropped } = parsePrefill({
      vendor: "x",
      url: "javascript:alert(1)",
      amount: "-5",
      ref: "a‮b",
      sgo: "'; drop table--",
    });
    expect(values).toEqual({});
    expect(dropped.sort()).toEqual(["amount", "ref", "sgo", "url", "vendor"]);
  });

  it("refuses websites that are not public http(s) addresses", () => {
    for (const url of ["http://127.0.0.1/admin", "https://user:pass@example.org", "file:///etc/passwd", "https://intranet", "https://site.local", "http://example.org:8080/"]) {
      expect(parsePrefill({ url }).dropped, url).toEqual(["url"]);
    }
  });

  it("refuses zero, fractional cents, huge amounts and non-numbers", () => {
    for (const amount of ["0", "0.00", "12.345", "100000000", "1e5", "abc", "NaN"]) expect(parsePrefill({ amount }).dropped, amount).toEqual(["amount"]);
    expect(parsePrefill({ amount: "100000" }).values.amountCents).toBe(10_000_000);
  });

  it("drops over-long raw values before parsing them", () => {
    expect(parsePrefill({ vendor: "a".repeat(PREFILL_RAW_MAX + 1) }).dropped).toEqual(["vendor"]);
    expect(parsePrefill({ vendor: "a".repeat(121) }).dropped).toEqual(["vendor"]);
    expect(parsePrefill({ ref: "r".repeat(101) }).dropped).toEqual(["ref"]);
  });

  it("keeps markup as plain text (it is rendered as text, never as HTML)", () => {
    expect(parsePrefill({ vendor: "<script>alert(1)</script>" }).values.vendor).toBe("<script>alert(1)</script>");
  });

  it("round-trips through prefillQuery", () => {
    const { values } = parsePrefill({ vendor: "Sun & Sea School", url: "sunsea.example.com", amount: "99.9", ref: "Q 7", sgo: "org_AbC123xyz456def789ghiJ" });
    const again = parsePrefill(new URLSearchParams(prefillQuery(values)));
    expect(again).toEqual({ values, dropped: [] });
    expect(prefillQuery({})).toBe("");
  });
});
