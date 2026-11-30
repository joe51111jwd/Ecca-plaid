/**
 * The vendor's payment page through the disbursements service. A link that is unknown, used, expired, revoked or
 * already answered, and a client that went over the rate limit, all get the same "this link does not work" page, so
 * the page never tells anyone whether a token exists.
 */
import type { Locale } from "@/i18n";
import { isAppError } from "@/lib/errors";
import type { AuditRequestInfo } from "@/server/audit";
import { getVendorPayView, type VendorPayView } from "@/server/disbursements";
import { splitStatements, type SplitStatements } from "../statements";

export type PayPage = { kind: "open"; view: VendorPayView; split: SplitStatements } | { kind: "unavailable" };

export async function loadPayPage(token: string, locale: Locale, request: AuditRequestInfo | null): Promise<PayPage> {
  let view: VendorPayView;
  try {
    view = await getVendorPayView(token, { request }, { locale });
  } catch (e) {
    if (isAppError(e) && (e.code === "not_found" || e.code === "rate_limited")) return { kind: "unavailable" };
    throw e;
  }
  const split = splitStatements(view.statements.paragraphs);
  // The statements' wording is versioned copy; a version without the three numbered statements is a programming error.
  if (!split) throw new Error(`vendor statements ${view.statements.version} do not have three numbered statements`);
  return { kind: "open", view, split };
}
