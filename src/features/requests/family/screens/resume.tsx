import { notFound, redirect } from "next/navigation";
import { isAppError } from "@/lib/errors";
import { getFamilyRequest, type FamilyRequestView } from "@/server/requests";
import { requireFamily, type SearchParams } from "../server/context";
import { familyRequestHref, firstOpenStep, stepHref } from "../wizard";
import { draftFacts } from "./wizard";

/** /apply/{id}: a draft continues at its first unfinished step; a sent request opens its own page. */
export async function renderDraftResume(id: string, query: SearchParams): Promise<never> {
  const ctx = await requireFamily(query, `/apply/${encodeURIComponent(id)}`);
  let draft: FamilyRequestView;
  try {
    draft = await getFamilyRequest(id, ctx.actor);
  } catch (e) {
    if (isAppError(e) && (e.code === "not_found" || e.code === "forbidden")) notFound();
    throw e;
  }
  if (draft.status !== "draft") redirect(familyRequestHref(draft.id, ctx.locale));
  redirect(stepHref(draft.id, firstOpenStep(draftFacts(draft)), ctx.locale));
}
