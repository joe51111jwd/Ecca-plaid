import { describe, expect, it } from "vitest";
import { charLength, escapeLike, hasUnsafeChars, normalizeEmail, normalizePhone, normalizeVendorName, parseWebsite } from "./normalize";

// Every vendor name, address and number below is SYNTHETIC.

describe("normalizeVendorName", () => {
  it("drops case, accents, punctuation, a leading 'the' and legal-form suffixes", () => {
    expect(normalizeVendorName("Bright Minds Tutoring, LLC")).toBe("bright minds tutoring");
    expect(normalizeVendorName("  the BRIGHT   minds tutoring inc. ")).toBe("bright minds tutoring");
    expect(normalizeVendorName("Escuela Música & Arte")).toBe("escuela musica and arte");
    expect(normalizeVendorName("Bright Minds Tutoring Co")).toBe("bright minds tutoring");
  });

  it("keeps service words that distinguish vendors and never returns an empty key", () => {
    expect(normalizeVendorName("Bright Minds Academy")).not.toBe(normalizeVendorName("Bright Minds Tutoring"));
    expect(normalizeVendorName("LLC")).toBe("llc");
    expect(normalizeVendorName("The")).toBe("the");
    expect(normalizeVendorName("!!!").length).toBeGreaterThan(0);
  });
});

describe("parseWebsite", () => {
  it("accepts http(s) and bare hosts, lower-cases the host and strips www. and the fragment", () => {
    expect(parseWebsite("synthetic-tutoring.example.com")).toEqual({ url: "https://synthetic-tutoring.example.com/", host: "synthetic-tutoring.example.com" });
    expect(parseWebsite("Synthetic-Tutoring.org/rates#top")).toEqual({ url: "https://synthetic-tutoring.org/rates", host: "synthetic-tutoring.org" });
    expect(parseWebsite("http://WWW.Synthetic-School.com")).toEqual({ url: "http://www.synthetic-school.com/", host: "synthetic-school.com" });
    expect(parseWebsite("https://www.com")?.host).toBe("www.com");
  });

  it("refuses other schemes, credentials, ports, IP addresses, local names and junk", () => {
    for (const bad of [
      "javascript:alert(1)",
      "ftp://synthetic.org",
      "data:text/html,<b>x</b>",
      "file:///etc/passwd",
      "https://user:pass@synthetic.org",
      "https://synthetic.org:8443",
      "http://127.0.0.1",
      "http://10.0.0.1/admin",
      "http://[::1]/",
      "http://localhost",
      "http://intranet",
      "https://synthetic.local",
      "https://synthetic.internal",
      "https://synthetic.test",
      "https://synthetic .org",
      "https://synthetic.org/‮gpj.exe",
      "",
      `https://synthetic.org/${"a".repeat(400)}`,
    ]) {
      expect(parseWebsite(bad), bad).toBeNull();
    }
  });
});

describe("contact details", () => {
  it("normalizes emails and refuses malformed ones", () => {
    expect(normalizeEmail("  Office@Synthetic-Tutoring.ORG ")).toBe("office@synthetic-tutoring.org");
    for (const bad of ["no-at-sign", "a@b", "a b@c.org", "a@@c.org", "<a@c.org>", "a@c.org\nBcc: x@y.org"]) expect(normalizeEmail(bad), bad).toBeNull();
  });

  it("keeps the digits of a phone number; a leading US 1 is dropped", () => {
    expect(normalizePhone("(713) 555-0100")).toBe("7135550100");
    expect(normalizePhone("+1 713.555.0100")).toBe("7135550100");
    expect(normalizePhone("555-0100")).toBeNull();
    expect(normalizePhone("call 713 555 0100")).toBeNull();
    expect(normalizePhone("1".repeat(20))).toBeNull();
  });
});

describe("text helpers", () => {
  it("detects control, zero-width and bidirectional-override characters", () => {
    expect(hasUnsafeChars("Bright Minds")).toBe(false);
    expect(hasUnsafeChars("Bright\u0000Minds")).toBe(true);
    expect(hasUnsafeChars("Bright​Minds")).toBe(true);
    expect(hasUnsafeChars("Bright‮Minds")).toBe(true);
  });

  it("counts code points and escapes LIKE wildcards", () => {
    expect(charLength("📚 Books")).toBe(7);
    expect(escapeLike("100%_off\\")).toBe("100\\%\\_off\\\\");
  });
});
