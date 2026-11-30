import { describe, expect, it } from "vitest";
import { FAMILY_TIMELINE_TYPES } from "@/server/requests";
import { requestCopy, type RequestCopy } from "./copy";

/** Every leaf of the dictionary: strings, and functions called with sample arguments. */
function leaves(value: unknown, path = ""): Array<[string, string]> {
  if (typeof value === "string") return [[path, value]];
  if (typeof value === "function") return [[path, String((value as (...a: string[]) => string)("X", "Y"))]];
  if (Array.isArray(value)) return value.flatMap((v, i) => leaves(v, `${path}[${i}]`));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
  return [];
}

describe("request copy", () => {
  const en = leaves(requestCopy("en"));
  const es = leaves(requestCopy("es"));

  it("has the same keys in English and Spanish, none empty", () => {
    expect(es.map(([k]) => k)).toEqual(en.map(([k]) => k));
    for (const [k, v] of [...en, ...es]) expect(v.trim(), k).not.toBe("");
  });

  it("follows the copy rules: no promise of a scholarship, no fee for families, never 'free', never claims to be a qualified digital wallet", () => {
    for (const [k, v] of [...en, ...es]) {
      expect(v, k).not.toMatch(/\bfree\b|\bgratis\b|\bgratuit/i);
      expect(v, k).not.toMatch(/you (will|are going to) (get|receive) (a|the) scholarship/i);
      expect(v, k).not.toMatch(/is a qualified digital wallet|satisf(y|ies) the (rule|regulation)/i);
    }
    const t: RequestCopy = requestCopy("en");
    expect(t.apply.rules.join(" ")).toMatch(/never pay/);
    expect(t.apply.proposed).toMatch(/proposed/);
    expect(t.send.notAPromise).toMatch(/does not promise/);
    // A family that already verified with the organization is told so, instead of being asked to "start" again.
    expect(t.income.haveResult("Synthetic Fund")).toBe("You already checked your income with Synthetic Fund. That result can be used for this request: nothing to upload again.");
    expect(t.income.useResult).not.toMatch(/start/i);
  });

  it("names every event a family may see on its timeline", () => {
    for (const type of FAMILY_TIMELINE_TYPES) {
      expect(requestCopy("en").events[type], type).toBeTruthy();
      expect(requestCopy("es").events[type], type).toBeTruthy();
    }
  });
});
