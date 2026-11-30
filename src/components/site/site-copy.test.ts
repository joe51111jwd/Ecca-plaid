import { describe, expect, it } from "vitest";
import { countWords, ENTRIES, HONEST, MELT, PIECES, pageBodyText, SITE_CTA, TICKER, tickerAsOf, WORD_BUDGET } from "./site-copy";

describe("site copy", () => {
  it("stays within the page word budget", () => {
    expect(countWords(pageBodyText())).toBeLessThanOrEqual(WORD_BUDGET);
  });

  it("counts words the way a reader does", () => {
    expect(countWords("CAP · $1,700 PER TAXPAYER")).toBe(4);
    expect(countWords("300% of area median")).toBe(4);
    expect(countWords("· ▪ →")).toBe(0);
  });

  it("keeps items short: numbered names 2-3 words, lines at most 6", () => {
    for (const item of PIECES.items) {
      expect(countWords(item.name)).toBeGreaterThanOrEqual(2);
      expect(countWords(item.name)).toBeLessThanOrEqual(3);
      expect(countWords(item.line)).toBeLessThanOrEqual(6);
    }
    for (const tile of ENTRIES.tiles) expect(countWords(tile.line)).toBeLessThanOrEqual(5);
    expect(MELT.captions).toHaveLength(3);
  });

  it("follows the copy rules: no 'free', proposed rules flagged, limits provisional", () => {
    const text = pageBodyText().toLowerCase();
    expect(text).not.toMatch(/\bfree\b/);
    expect(HONEST.chips.some((c) => /proposed rules/i.test(c))).toBe(true);
    expect(HONEST.chips.some((c) => /provisional/i.test(c))).toBe(true);
    // Never claims the IRS table or SGO list is published.
    expect(text).not.toMatch(/irs (table|list) (is|has been) published/);
  });

  it("states only the dated facts from the spec", () => {
    expect(Object.fromEntries(TICKER.map((i) => [i.label, i.value]))).toEqual({
      "Credit starts": "Jan 1, 2027",
      "Comments due": "Dec 1, 2026",
      "State SGO lists due": "Feb 15, 2027",
      Cap: "$1,700 per taxpayer",
      Limit: "300% of area median",
      Texas: "254 counties",
    });
  });

  it("points the call to action at the test workspace signup", () => {
    expect(SITE_CTA.href).toBe("/sgo/signup");
    expect(ENTRIES.tiles.map((t) => t.href)).toEqual(["/give", "/apply", "/sgo", "/partner"]);
  });

  describe("dated ticker items", () => {
    const labels = (today: string) => tickerAsOf(today).map((i) => i.label);

    it("keeps every item before its day, and through the day itself", () => {
      expect(labels("2026-11-30")).toEqual(["Credit starts", "Comments due", "State SGO lists due", "Cap", "Limit", "Texas"]);
      expect(labels("2026-12-01")).toContain("Comments due");
    });

    it("drops the comment deadline the day after it passes", () => {
      expect(labels("2026-12-02")).not.toContain("Comments due");
      expect(labels("2026-12-02")).toContain("Credit starts");
    });

    it("reads the credit start as past instead of dropping it, and drops the SGO list date after Feb 15, 2027", () => {
      expect(tickerAsOf("2027-01-02")).toContainEqual({ label: "Credit started", value: "Jan 1, 2027" });
      expect(labels("2027-01-02")).not.toContain("Credit starts");
      expect(labels("2027-02-15")).toContain("State SGO lists due");
      expect(labels("2027-02-16")).toEqual(["Credit started", "Cap", "Limit", "Texas"]);
    });

    it("never drops undated facts", () => {
      expect(labels("2099-01-01")).toEqual(expect.arrayContaining(["Cap", "Limit", "Texas"]));
    });

    it("uses the US Central calendar day at the page: late evening of Dec 1 Central is still Dec 1", async () => {
      const { centralDateString } = await import("@/lib/clock");
      // 2026-12-02T05:30Z is 11:30 pm on Dec 1 in Chicago.
      expect(labels(centralDateString(new Date("2026-12-02T05:30:00Z")))).toContain("Comments due");
      expect(labels(centralDateString(new Date("2026-12-02T06:30:00Z")))).not.toContain("Comments due");
    });
  });
});
