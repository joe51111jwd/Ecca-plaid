import { renderDraftResume } from "@/features/requests/family/screens/resume";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = "force-dynamic";

/** /apply/{id} — continues a saved draft at its first unfinished step (a sent request opens its own page). */
export default async function DraftPage({ params, searchParams }: Props) {
  return renderDraftResume((await params).id, await searchParams);
}
