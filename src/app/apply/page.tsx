import type { Metadata } from "next";
import { renderApplyLanding } from "@/features/requests/family/screens/landing";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Apply for scholarship funding" };

/** /apply — the public door: apply for scholarship funding at any school, tutor or program. */
export default async function ApplyPage({ searchParams }: Props) {
  return renderApplyLanding(await searchParams);
}
