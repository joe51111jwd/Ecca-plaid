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
  website: "analytical-engines.com",
  offerings: ["tutoring", "online", "tutoring"],
  families: "51-250",
  state: "New York",
};

describe("parseStipendSignup", () => {
  it("normalizes a valid form", () => {
    const r = parseStipendSignup(form(valid));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.email).toBe("ada@example.com");
    expect(r.data.offerings).toEqual(["tutoring", "online"]);
    expect(r.data.website).toBe("https://analytical-engines.com");
  });

  it("treats a blank website as none", () => {
    const r = parseStipendSignup(form({ ...valid, website: "  " }));
    expect(r.ok && r.data.website).toBeUndefined();
  });

  it("reports every bad field at once", () => {
    const r = parseStipendSignup(form({ ...valid, email: "ada@", website: "not a site", offerings: [], state: "Atlantis" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.fieldErrors.email).toMatch(/valid email/);
    expect(r.fieldErrors.website).toMatch(/example\.com/);
    expect(r.fieldErrors.offerings).toBeDefined();
    expect(r.fieldErrors.state).toBeDefined();
  });
});

describe("saveStipendSignup", () => {
  useTestDb();

  it("creates once per email and updates on a second signup", async () => {
    const first = parseStipendSignup(form(valid));
    if (!first.ok) throw new Error("expected valid");
    const a = await saveStipendSignup(first.data);
    expect(a).toMatchObject({ created: true, position: 1 });

    const second = parseStipendSignup(form({ ...valid, company: "Engines Ltd", families: "251-1000" }));
    if (!second.ok) throw new Error("expected valid");
    const b = await saveStipendSignup(second.data);
    expect(b).toEqual({ id: a.id, created: false, position: 1 });

    const other = parseStipendSignup(form({ ...valid, email: "grace@example.com" }));
    if (!other.ok) throw new Error("expected valid");
    expect(await saveStipendSignup(other.data)).toMatchObject({ created: true, position: 2 });

    const rows = await (await getDb()).select().from(schema.stipendSignups);
    const ada = rows.find((r) => r.email === "ada@example.com");
    expect(rows).toHaveLength(2);
    expect(ada).toMatchObject({ company: "Engines Ltd", families: "251-1000", state: "New York" });
  });
});
