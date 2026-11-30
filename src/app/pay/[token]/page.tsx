import type { Metadata } from "next";
import { renderPayPage } from "@/features/requests/vendor/screen";

type Props = { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = "force-dynamic";

/** Never indexed, and the token never leaves in a Referer header. */
export const metadata: Metadata = { title: "Payment", robots: { index: false, follow: false, nocache: true }, referrer: "no-referrer" };

/** /pay/{token} — a vendor's single-use payment link. */
export default async function PayPage({ params, searchParams }: Props) {
  return renderPayPage((await params).token, await searchParams);
}
