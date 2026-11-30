/**
 * The pure parts of the walkthrough recorder: caption reading time, timestamps, the title-card markup (escaped), the
 * text version of the video, the chapter list, the "Apply at any vendor" deep link, --export, and the copy rules every
 * caption and card must keep.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parsePrefill } from "@/features/requests/family/prefill";
import { ANY_VENDOR, anyVendorDeepLink, cardHtml, CHAPTER_TITLES, clock, MIN_CAPTION_MS, MIN_CARD_MS, MS_PER_CHAR, parseExports, readingMs, renderScript, type TimelineEntry } from "./record-demo";

describe("readingMs", () => {
  it("is roughly 60 ms (55 ms) per character, never under the minimum", () => {
    expect(MS_PER_CHAR).toBe(55);
    expect(readingMs("")).toBe(MIN_CAPTION_MS);
    expect(readingMs("short")).toBe(3_000);
    const long = "x".repeat(100);
    expect(readingMs(long)).toBe(5_500);
    expect(readingMs("abc", MIN_CARD_MS)).toBe(MIN_CARD_MS);
    expect(readingMs("x".repeat(200), MIN_CARD_MS, 42)).toBe(8_400);
  });
});

describe("clock", () => {
  it("formats m:ss and rounds to the nearest second", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(59_499)).toBe("0:59");
    expect(clock(59_500)).toBe("1:00");
    expect(clock(605_000)).toBe("10:05");
    expect(clock(-5)).toBe("0:00");
  });
});

describe("cardHtml", () => {
  it("escapes every piece of text so a caption can never inject markup", () => {
    const html = cardHtml("K<b>", 'Title "&" <script>alert(1)</script>', ["a < b", "c > d"]);
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Title &quot;&amp;&quot;");
    expect(html).toContain("<li>a &lt; b</li>");
    expect(html).toContain("K&lt;b&gt;");
    expect(html).toContain("synthetic data only");
  });
});

describe("renderScript", () => {
  const chapters = [
    { id: 0, title: "Intro" },
    { id: 1, title: "Website" },
    { id: 2, title: "Skipped" },
  ];
  const entries: TimelineEntry[] = [
    { chapter: 0, atMs: 0, kind: "card", lines: ["Passport: Title", "Line one"] },
    { chapter: 1, atMs: 4_000, kind: "caption", lines: ["The home page."] },
    { chapter: 1, atMs: 65_000, kind: "caption", lines: ["Later."] },
  ];
  const starts = new Map([
    [0, 0],
    [1, 30_000],
  ]);

  it("places every card and caption at its time in the joined video", () => {
    const md = renderScript(chapters, entries, starts, 125_000, "2026-11-19");
    expect(md).toContain("## 0:00 — Chapter 0: Intro");
    expect(md).toContain("**[0:00] Title card**");
    expect(md).toContain("> Line one");
    expect(md).toContain("## 0:30 — Chapter 1: Website");
    expect(md).toContain("- **[0:34]** The home page.");
    expect(md).toContain("- **[1:35]** Later.");
    expect(md).toContain("(`passport-walkthrough.mp4`, 2:05)");
  });

  it("leaves out chapters that were not recorded and never prints three blank lines", () => {
    const md = renderScript(chapters, entries, starts, 125_000, "2026-11-19");
    expect(md).not.toContain("Skipped");
    expect(md).not.toMatch(/\n{3,}/);
    expect(md.endsWith("\n")).toBe(true);
  });
});

describe("chapters", () => {
  it("are numbered 0 to 8 in order, with the any-vendor chapter right after the camp handoff", () => {
    expect(CHAPTER_TITLES.map((c) => c.id)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(CHAPTER_TITLES.find((c) => c.id === 5)!.title).toBe("The camp handoff");
    expect(CHAPTER_TITLES.find((c) => c.id === 6)!.title).toBe("Apply at any vendor");
    expect(CHAPTER_TITLES.find((c) => c.id === 7)!.title).toBe("Your admin console");
  });

  const source = readFileSync(join(__dirname, "record-demo.ts"), "utf8");

  it("cards match the chapter list: nine chapters in the overview, each card numbered as its chapter", () => {
    expect(source).toContain('"Nine short chapters"');
    for (const { id } of CHAPTER_TITLES.filter((c) => c.id > 0)) expect(source, `chapter ${id}`).toContain(`r.card("Chapter ${id}"`);
    expect(source).not.toContain('r.card("Chapter 9"');
    // The closing cards say what is simulated and what a partner must bring.
    expect(source).toMatch(/single-use cards and vendor payouts \(no money moves\)/);
    expect(source).toMatch(/card-issuing and payout partner that brings a bank/);
  });

  it("keeps the ground rules: nothing promised, the organization decides, proposed rules, no claim of being a qualified wallet", () => {
    expect(source).not.toMatch(/is a qualified digital wallet|satisf(y|ies) the (proposed )?rule|guarantee|will (get|receive) (a|the) scholarship/i);
    const chapter6 = source.slice(source.indexOf('r.card("Chapter 6"'), source.indexOf('r.card("Chapter 7"'));
    expect(chapter6).toContain("The organization decides; nothing is promised.");
    expect(chapter6).toContain("proposed, not final");
    expect(chapter6).toContain("no money moves");
    expect(chapter6).toContain("never paid a fee");
  });
});

describe("anyVendorDeepLink", () => {
  it("is a link the /apply page reads back exactly, with nothing dropped", () => {
    const link = anyVendorDeepLink();
    expect(link.startsWith("/apply?")).toBe(true);
    const parsed = parsePrefill(new URL(link, "http://localhost").searchParams);
    expect(parsed.dropped).toEqual([]);
    expect(parsed.values).toMatchObject({ vendor: ANY_VENDOR.name, amountCents: ANY_VENDOR.amountCents, ref: ANY_VENDOR.reference, host: ANY_VENDOR.website });
  });

  it("uses only reserved example.com addresses", () => {
    expect(ANY_VENDOR.website.endsWith(".example.com")).toBe(true);
    expect(ANY_VENDOR.email.endsWith(".example.com")).toBe(true);
  });
});

describe("parseExports", () => {
  it("reads <chapter>=<file.mp4>", () => {
    expect(parseExports(["6=docs/demo/any-vendor.mp4", " 0=out/intro.mp4 "])).toEqual([
      { chapter: 6, file: "docs/demo/any-vendor.mp4" },
      { chapter: 0, file: "out/intro.mp4" },
    ]);
    expect(parseExports([])).toEqual([]);
  });

  it("refuses an unknown chapter, a missing file or another format", () => {
    expect(() => parseExports(["9=x.mp4"])).toThrow(/known chapter/);
    expect(() => parseExports(["6="])).toThrow();
    expect(() => parseExports(["six=x.mp4"])).toThrow();
    expect(() => parseExports(["6=x.mov"])).toThrow(/\.mp4/);
  });
});
