import { redirect } from "next/navigation";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** /apply/new — the first step of a new request (query, such as a prefill, is kept). */
export default async function NewRequestPage({ searchParams }: Props) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) if (typeof v === "string") sp.set(k, v);
  const s = sp.toString();
  redirect(`/apply/new/who${s ? `?${s}` : ""}`);
}
