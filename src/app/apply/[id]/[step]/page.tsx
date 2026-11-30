import type { Metadata } from "next";
import { renderWizardStep } from "@/features/requests/family/screens/wizard";

type Props = { params: Promise<{ id: string; step: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Your request", robots: { index: false, follow: false } };

/** /apply/{id}/{step} — a step of a saved draft. */
export default async function DraftStepPage({ params, searchParams }: Props) {
  const { id, step } = await params;
  return renderWizardStep(id, step, await searchParams);
}
