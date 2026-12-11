import { describe, expect, it } from "vitest";
import { useTestDb } from "../../../tests/helpers/db";
import { getDb, schema } from "@/db/client";
import { parseStipendSignup, saveStipendSignup } from "./signup";

function form(fields: Record<string, string | string[]>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const item of Array.isArray(v) ? v : [v]) fd.append(k, item);
  return fd;
}

const valid = {
  email: "  Ada@Example.COM ",
  fullName: "Ada Lovelace",
  company: "Analytical Engines",
  teamSize: "11-50",
  country: "United Kingdom",
  allowances: ["learning", "home_office", "learning"],
  monthlyPerPerson: "150",
};

describe("parseStipendSignup", () => {
  it("normalizes a valid form", () => {
    const r = parseStipendSignup(form(valid));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.email).toBe("ada@example.com");
    expect(r.data.allowances).toEqual(["learning", "home_office"]);
    expect(r.data.monthlyPerPerson).toBe(150);
  });

  it("reports every bad field at once", () => {
    const r = parseStipendSignup(form({ ...valid, email: "ada@", allowances: [], monthlyPerPerson: "2" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.fieldErrors.email).toMatch(/valid email/);
    expect(r.fieldErrors.allowances).toBeDefined();
    expect(r.fieldErrors.monthlyPerPerson).toBeDefined();
  });
});

describe("saveStipendSignup", () => {
  useTestDb();

  it("creates once per email and updates on a second signup", async () => {
    const first = parseStipendSignup(form(valid));
    if (!first.ok) throw new Error("expected valid");
    const a = await saveStipendSignup(first.data);
    expect(a).toMatchObject({ created: true, position: 1 });

    const second = parseStipendSignup(form({ ...valid, company: "Engines Ltd", monthlyPerPerson: "200" }));
    if (!second.ok) throw new Error("expected valid");
    const b = await saveStipendSignup(second.data);
    expect(b).toEqual({ id: a.id, created: false, position: 1 });

    const other = parseStipendSignup(form({ ...valid, email: "grace@example.com" }));
    if (!other.ok) throw new Error("expected valid");
    expect(await saveStipendSignup(other.data)).toMatchObject({ created: true, position: 2 });

    const rows = await (await getDb()).select().from(schema.stipendSignups);
    const ada = rows.find((r) => r.email === "ada@example.com");
    expect(rows).toHaveLength(2);
    expect(ada).toMatchObject({ company: "Engines Ltd", monthlyPerPersonCents: 20000 });
  });
});
