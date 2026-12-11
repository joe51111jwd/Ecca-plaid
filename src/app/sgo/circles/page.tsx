import type { Metadata } from "next";
import Link from "next/link";
import { revalidatePath } from "next/cache";
import { Badge, Button, Card, CardHeader, Field, Input, LegalNote, Money, PageHeader, Select, Textarea } from "@/components/ui";
import { roleAtLeast } from "@/server/auth";
import { createGivingCircle, GIVING_CIRCLE_NON_EARMARK_NOTICE, listSgoGivingCircles } from "@/server/circles";
import { SGO_PATHS } from "@/features/sgo/nav";
import { MANAGE_ROLE } from "@/features/sgo/policy";
import { requireSgoActor, requireSgoPage } from "@/features/sgo/server/context";

export const metadata: Metadata = { title: "Giving circles" };

async function createCircleAction(formData: FormData) {
  "use server";
  const ctx = await requireSgoActor();
  if (!roleAtLeast(ctx.role, MANAGE_ROLE)) return;
  const slug = String(formData.get("slug") ?? "").trim().toLowerCase();
  const name = String(formData.get("name") ?? "").trim();
  const beneficiaryName = String(formData.get("beneficiaryName") ?? "").trim();
  const beneficiaryKind = String(formData.get("beneficiaryKind") ?? "youth_program") as "school_community" | "youth_program" | "alumni_cohort" | "general_fund";
  const description = String(formData.get("description") ?? "").trim() || null;
  const goalDollars = Number(formData.get("goalDollars") ?? "0");
  const goalCents = Number.isFinite(goalDollars) && goalDollars > 0 ? Math.round(goalDollars * 100) : null;
  await createGivingCircle(
    ctx.org.id,
    ctx.mode,
    { slug, name, beneficiaryName, beneficiaryKind, description, goalCents },
    { type: "user", userId: ctx.user.id },
  );
  revalidatePath(SGO_PATHS.circles);
  revalidatePath("/circles");
}

export default async function SgoCirclesPage() {
  const ctx = await requireSgoPage(SGO_PATHS.circles);
  const canManage = roleAtLeast(ctx.role, MANAGE_ROLE);
  const circles = await listSgoGivingCircles(ctx.org.id, ctx.mode);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Giving circles"
        description="Host shareable community or alumni giving circles that funnel IRC §25F contributions into your segregated account."
      />

      {canManage ? (
        <Card>
          <CardHeader title="Create a giving circle" level={2} description="Each circle gets a public page at /circles/<slug> that links straight into your giving flow." />
          <form action={createCircleAction} className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Circle name">
                <Input name="name" required placeholder="Austin Youth Coding Circle" maxLength={120} />
              </Field>
              <Field label="URL slug" hint="Lowercase letters, digits, hyphens.">
                <Input name="slug" required placeholder="austin-youth-coding" maxLength={64} />
              </Field>
              <Field label="Community or program focus" hint="Never an individual student.">
                <Input name="beneficiaryName" required placeholder="Hack Club Austin Community" maxLength={120} />
              </Field>
              <Field label="Circle kind">
                <Select name="beneficiaryKind" defaultValue="youth_program">
                  <option value="youth_program">Youth program</option>
                  <option value="school_community">School community</option>
                  <option value="alumni_cohort">Alumni cohort</option>
                  <option value="general_fund">General fund</option>
                </Select>
              </Field>
              <Field label="Goal (USD)" optional>
                <Input name="goalDollars" type="number" min="100" step="1" placeholder="17000" />
              </Field>
            </div>
            <Field label="Description" optional>
              <Textarea name="description" rows={2} placeholder="Describe the community rallying behind K-12 scholarships." maxLength={1500} />
            </Field>
            <Button type="submit">Create giving circle</Button>
          </form>
        </Card>
      ) : null}

      <Card>
        <CardHeader title={`Active & saved circles (${circles.length})`} level={2} />
        {circles.length === 0 ? (
          <p className="mt-3 text-sm text-fg-muted">No giving circles created in {ctx.mode} mode yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-line">
            {circles.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-fg">{c.name}</span>
                    <Badge tone={c.status === "active" ? "success" : "neutral"} size="sm">
                      {c.status}
                    </Badge>
                  </div>
                  <p className="text-xs text-fg-muted">
                    /circles/{c.slug} · {c.beneficiaryName}
                    {c.goalCents ? (
                      <>
                        {" "}· Goal <Money cents={c.goalCents} />
                      </>
                    ) : null}
                  </p>
                </div>
                <Link href={`/circles/${c.slug}`} className="text-sm font-medium text-brand-700 hover:underline">
                  Open public page
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <LegalNote>{GIVING_CIRCLE_NON_EARMARK_NOTICE}</LegalNote>
    </div>
  );
}
