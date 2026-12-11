import { describe, expect, it } from "vitest";
import { getDb, schema } from "@/db/client";
import { newId } from "@/lib/ids";
import { useTestDb } from "../../../tests/helpers/db";
import { createGivingCircle, getPublicGivingCircle, listPublicGivingCircles, updateGivingCircleStatus } from "./index";

describe("giving circles", () => {
  useTestDb();

  it("creates a circle, enforces unique slugs, exposes public view with non-earmarking notice, and updates status", async () => {
    const db = await getDb();
    const sgoOrgId = newId("org");
    await db.insert(schema.organizations).values({ id: sgoOrgId, type: "sgo", name: "Lone Star SGO", slug: "ls-circle-sgo", status: "active" });
    await db.insert(schema.sgoProfiles).values({ orgId: sgoOrgId, displayName: "Lone Star SGO", state: "TX" });

    const created = await createGivingCircle(
      sgoOrgId,
      "test",
      {
        slug: "austin-hack-club",
        name: "Austin Youth Coding Circle",
        beneficiaryName: "Hack Club Austin Community",
        beneficiaryKind: "youth_program",
        description: "Community alumni pooling §25F contributions to support K-12 STEM scholarship funds in Texas.",
        goalCents: 1_700_000,
      },
      { type: "system", reason: "test" },
    );
    expect(created.slug).toBe("austin-hack-club");

    await expect(
      createGivingCircle(
        sgoOrgId,
        "test",
        { slug: "austin-hack-club", name: "Duplicate", beneficiaryName: "Dup" },
        { type: "system", reason: "test" },
      ),
    ).rejects.toMatchObject({ code: "conflict" });

    const pub = await getPublicGivingCircle("austin-hack-club");
    expect(pub).not.toBeNull();
    expect(pub!.sgo.slug).toBe("ls-circle-sgo");
    expect(pub!.nonEarmarkNotice.toLowerCase()).toContain("earmark");

    const all = await listPublicGivingCircles({ mode: "test" });
    expect(all).toHaveLength(1);

    await updateGivingCircleStatus(sgoOrgId, created.id, "archived", { type: "system", reason: "test" });
    expect(await getPublicGivingCircle("austin-hack-club")).toBeNull();
  });
});
