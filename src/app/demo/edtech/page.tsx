import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicShell } from "@/components/layout";
import { Button, Card } from "@/components/ui";
import { NovaMathCheckoutDemo } from "@/features/demo-edtech/NovaMathCheckoutDemo";
import { getDemoEdtech } from "@/features/demo-edtech/server";
import { ActionForm } from "@/features/handoff/components/ActionForm";
import { demoEnabled } from "@/features/handoff/policy";
import { setupEdtechDemoAction } from "./actions";

export const metadata: Metadata = {
  title: "EdTech Checkout Demo — NovaMath AI Tutor × Passport",
  description: "Interactive sandbox demo of Passport's drop-in <passport-button> scholarship checkout on an EdTech SaaS checkout page.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function EdTechCheckoutDemoPage() {
  if (!demoEnabled()) notFound();
  const demo = await getDemoEdtech();

  return (
    <PublicShell>
      {demo ? (
        <NovaMathCheckoutDemo
          publishableKey={demo.publishableKey}
          businessName={demo.displayName}
          sgoName={demo.sgoName}
          bookingAmountCents={39_900}
        />
      ) : (
        <div className="mx-auto max-w-xl px-4 py-12">
          <Card className="space-y-4">
            <h1 className="font-display text-xl font-semibold text-fg">Set up the EdTech instant checkout demo</h1>
            <p className="text-sm text-fg-muted">
              Creates the synthetic NovaMath AI Tutor business, partner scholarship organization with standing auto-approval enabled in test mode, and a community giving circle. Synthetic data only.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <ActionForm action={setupEdtechDemoAction} submitLabel="Set up the EdTech demo" pendingText="Setting up…">
                <span />
              </ActionForm>
              <Button href="/edtech" variant="secondary" size="sm">
                Back to EdTech overview
              </Button>
            </div>
          </Card>
        </div>
      )}
    </PublicShell>
  );
}
