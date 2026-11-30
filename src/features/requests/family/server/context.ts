/**
 * Who is acting on a family request screen, through the services' public APIs: the signed-in person (the same session
 * as the income-check flow), their household, the language and the mode new requests are made in.
 */
import { redirect } from "next/navigation";
import type { Mode } from "@/db/schema";
import { firstParam, resolveLocale, type SearchParams } from "@/features/intake/server/context";
import { getFamilyUser } from "@/features/intake/server/session";
import type { Locale } from "@/i18n";
import { getRequestInfo, type User } from "@/server/auth";
import { getOrCreateHouseholdForUser, type HouseholdView } from "@/server/households";
import { defaultRequestMode, type RequestFamilyActor } from "@/server/requests";
import { requestCopy, type RequestCopy } from "../copy";

export { firstParam, type SearchParams };

export interface FamilyContext {
  user: User;
  household: HouseholdView;
  locale: Locale;
  t: RequestCopy;
  mode: Mode;
  actor: RequestFamilyActor;
  isOwner: boolean;
}

/** `/sign-in?next=…` for this path (keeping Spanish). */
export function signInHref(next: string, locale: Locale): string {
  const sp = new URLSearchParams({ next });
  if (locale === "es") sp.set("lang", "es");
  return `/sign-in?${sp.toString()}`;
}

/** The signed-in family context, or a redirect to sign-in that comes back to `here`. */
export async function requireFamily(query: SearchParams, here: string): Promise<FamilyContext> {
  const user = await getFamilyUser("page");
  if (!user) redirect(signInHref(here, await resolveLocale(query)));
  const { household } = await getOrCreateHouseholdForUser(user.id);
  const locale = await resolveLocale(query, household.locale);
  return { user, household, locale, t: requestCopy(locale), mode: defaultRequestMode(), actor: { userId: user.id, request: await getRequestInfo() }, isOwner: household.access === "owner" };
}

/** The same for a server action: null when nobody is signed in (the action answers "sign in again"). */
export async function familyForAction(locale: Locale): Promise<FamilyContext | null> {
  const user = await getFamilyUser("page");
  if (!user) return null;
  const { household } = await getOrCreateHouseholdForUser(user.id);
  return { user, household, locale, t: requestCopy(locale), mode: defaultRequestMode(), actor: { userId: user.id, request: await getRequestInfo() }, isOwner: household.access === "owner" };
}
