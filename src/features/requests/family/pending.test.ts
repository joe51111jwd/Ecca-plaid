import { describe, expect, it } from "vitest";
import { encryptField } from "@/lib/crypto";
import { emptyPending, openPending, PENDING_CHUNK_CHARS, PENDING_MAX_CHUNKS, sealPending, withPrefill, type PendingRequest } from "./pending";

const owner = { userId: "usr_synthetic1", householdId: "hh_synthetic1" };

function full(): PendingRequest {
  return {
    ...emptyPending(owner.userId, owner.householdId, "test", { vendor: "SYNTHETIC Vendor", amountCents: 1000 }),
    studentMemberId: "hm_synthetic",
    vendor: { kind: "new", name: "SYNTHETIC Tutoring", vendorKind: "tutoring", website: "https://synthetic.example.com/", contactEmail: "billing@synthetic.example.com" },
    expense: { category: "academic_tutoring", description: "SYNTHETIC: tutoring", amountCents: 125_000, servicePeriodStart: "2027-01-11", servicePeriodEnd: "2027-05-21", vendorReference: "INV-1", alreadyPaid: false, chargedByStudentSchool: false },
  };
}

describe("pending request cookies", () => {
  it("round-trips for the same person and household", () => {
    const p = full();
    const chunks = sealPending(p);
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(openPending(chunks, owner)).toEqual(p);
  });

  it("never reveals its contents in the cookie", () => {
    const joined = sealPending(full()).join("");
    expect(joined).not.toContain("SYNTHETIC");
    expect(joined).not.toContain("billing@");
    expect(joined).toMatch(/^[A-Za-z0-9._-]+$/);
  });

  it("is discarded for another person or household", () => {
    const chunks = sealPending(full());
    expect(openPending(chunks, { ...owner, userId: "usr_other" })).toBeNull();
    expect(openPending(chunks, { ...owner, householdId: "hh_other" })).toBeNull();
  });

  it("is discarded when tampered with, truncated, reordered, missing or made with another purpose key", () => {
    const chunks = sealPending(full());
    const s = chunks.join("");
    const flipped = s.slice(0, 40) + (s[40] === "A" ? "B" : "A") + s.slice(41);
    expect(openPending([flipped], owner)).toBeNull();
    expect(openPending([s.slice(0, s.length - 5)], owner)).toBeNull();
    expect(openPending([], owner)).toBeNull();
    expect(openPending([undefined, s], owner)).toBeNull();
    expect(openPending([encryptField("{}", "field")], owner)).toBeNull();
    expect(openPending(["garbage"], owner)).toBeNull();
  });

  it("fits the worst case (every field at its limit, in 4-byte characters) within the chunk budget", () => {
    const emoji = "😀";
    const p: PendingRequest = {
      ...full(),
      vendor: { kind: "new", name: emoji.repeat(120), vendorKind: "other", website: `https://${"a".repeat(60)}.example.com/${"p".repeat(200)}`, contactEmail: `${"b".repeat(60)}@${"c".repeat(60)}.example.com` },
      expense: { ...full().expense!, description: Array.from({ length: 1000 }, (_, i) => String.fromCodePoint(0x1f300 + ((i * 7919) % 700))).join(""), vendorReference: emoji.repeat(100) },
      prefill: { vendor: emoji.repeat(120), ref: emoji.repeat(100), url: `https://${"u".repeat(200)}.example.com/`, host: "u.example.com", sgo: "org_AbC123xyz456def789ghiJ", amountCents: 1 },
    };
    const chunks = sealPending(p);
    expect(chunks.length).toBeLessThanOrEqual(PENDING_MAX_CHUNKS);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(PENDING_CHUNK_CHARS);
    expect(openPending(chunks, owner)).toEqual(p);
  });

  it("refuses to seal values outside the field limits", () => {
    expect(() => sealPending({ ...full(), expense: { ...full().expense!, amountCents: -1 } })).toThrow();
    expect(() => sealPending({ ...full(), mode: "prod" as never })).toThrow();
  });

  it("takes a newer deep link's details but keeps the steps already done", () => {
    // Regression: with unsaved steps on the device, a second provider's link was shown on /apply to confirm and then
    // silently dropped by the wizard.
    const p = full();
    const next = withPrefill(p, { vendor: "SYNTHETIC Other School", amountCents: 50_000, ref: "Q-9" });
    expect(next.prefill).toEqual({ vendor: "SYNTHETIC Other School", amountCents: 50_000, ref: "Q-9" });
    expect({ ...next, prefill: p.prefill }).toEqual(p);
    expect(withPrefill(p, {})).toBe(p);
    expect(openPending(sealPending(next), owner)).toEqual(next);
  });
});
