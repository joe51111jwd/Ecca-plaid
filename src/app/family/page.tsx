import type { Metadata } from "next";
import { renderFamilyHome } from "@/features/intake/screens";
import { renderRequestsPanel } from "@/features/requests/family/screens/requests-panel";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "My household", robots: { index: false, follow: false } };

/** /family — the signed-in household page, with the household's purchase requests at the top. */
export default async function FamilyHomePage({ searchParams }: Props) {
  return renderFamilyHome(await searchParams, renderRequestsPanel);
}
