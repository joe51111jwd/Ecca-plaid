import type { Metadata } from "next";
import { renderWizardStep } from "@/features/requests/family/screens/wizard";

type Props = { params: Promise<{ step: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "New request", robots: { index: false, follow: false } };

/** /apply/new/{step} — steps 1 to 3 of a new request, before the draft is saved. */
export default async function NewRequestStepPage({ params, searchParams }: Props) {
  return renderWizardStep(null, (await params).step, await searchParams);
}
