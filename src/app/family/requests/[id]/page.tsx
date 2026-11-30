import type { Metadata } from "next";
import { renderFamilyRequest } from "@/features/requests/family/screens/request";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Your request", robots: { index: false, follow: false } };

/** /family/requests/{id} — where the family's request stands and what is needed from them. */
export default async function FamilyRequestPage({ params, searchParams }: Props) {
  return renderFamilyRequest((await params).id, await searchParams);
}
