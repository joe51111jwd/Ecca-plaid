/**
 * Deep-link prefill for /apply: `?vendor=&url=&amount=&ref=&sgo=`. Anyone can write such a link (a school's website,
 * a message), so every value is untrusted text: validated, length-limited, cleaned to one line, shown to the family to
 * confirm and never fetched. A value that fails its check is dropped (and the page says some details were left out);
 * it never blocks the page. Pure.
 */
import { parseUsdToCents } from "@/lib/money";
import { MAX_REQUEST_CENTS, REQUEST_LIMITS } from "@/server/requests";
import { charLength, cleanLine, hasUnsafeChars, parseWebsite, VENDOR_LIMITS } from "@/server/vendors";

export const PREFILL_KEYS = ["vendor", "url", "amount", "ref", "sgo"] as const;
export type PrefillKey = (typeof PREFILL_KEYS)[number];

export interface Prefill {
  /** The provider's name as the link gave it. */
  vendor?: string;
  /** The provider's website, normalized (never fetched). */
  url?: string;
  /** Display host of `url`. */
  host?: string;
  amountCents?: number;
  /** The provider's invoice or quote number. */
  ref?: string;
  /** An organization id to suggest in step 3 (used only if that organization accepts the household's requests). */
  sgo?: string;
}

export interface ParsedPrefill {
  values: Prefill;
  /** Keys that were present but could not be used. */
  dropped: PrefillKey[];
}

/** Longest raw value read from the query (anything longer is dropped before parsing). */
export const PREFILL_RAW_MAX = 400;
/** Shape of an organization id (`org_` and 22 URL-safe characters, see src/lib/ids). */
const ORG_ID = /^org_[A-Za-z0-9_-]{8,64}$/;

type Query = Record<string, string | string[] | undefined> | URLSearchParams;

function raw(query: Query, key: PrefillKey): string | undefined {
  if (query instanceof URLSearchParams) return query.get(key) ?? undefined;
  const v = query[key];
  return Array.isArray(v) ? v[0] : v;
}

function line(value: string, max: number, min = 1): string | null {
  if (hasUnsafeChars(value)) return null;
  const v = cleanLine(value);
  const len = charLength(v);
  return len >= min && len <= max ? v : null;
}

export function parsePrefill(query: Query): ParsedPrefill {
  const values: Prefill = {};
  const dropped: PrefillKey[] = [];
  for (const key of PREFILL_KEYS) {
    const input = raw(query, key);
    if (input === undefined || input.trim() === "") continue;
    if (input.length > PREFILL_RAW_MAX) {
      dropped.push(key);
      continue;
    }
    let ok = false;
    switch (key) {
      case "vendor": {
        const v = line(input, VENDOR_LIMITS.name.max, VENDOR_LIMITS.name.min);
        if (v) [values.vendor, ok] = [v, true];
        break;
      }
      case "url": {
        const site = parseWebsite(input);
        if (site) [values.url, values.host, ok] = [site.url, site.host, true];
        break;
      }
      case "amount": {
        const cents = parseUsdToCents(input);
        if (cents !== null && cents > 0 && cents <= MAX_REQUEST_CENTS) [values.amountCents, ok] = [cents, true];
        break;
      }
      case "ref": {
        const v = line(input, REQUEST_LIMITS.vendorReference);
        if (v) [values.ref, ok] = [v, true];
        break;
      }
      case "sgo": {
        const v = input.trim();
        if (ORG_ID.test(v)) [values.sgo, ok] = [v, true];
        break;
      }
    }
    if (!ok) dropped.push(key);
  }
  return { values, dropped };
}

/** The prefill as a query string (no leading "?"), to carry it through sign-in; empty when there is nothing. */
export function prefillQuery(p: Prefill): string {
  const sp = new URLSearchParams();
  if (p.vendor) sp.set("vendor", p.vendor);
  if (p.url) sp.set("url", p.url);
  if (p.amountCents !== undefined) sp.set("amount", (p.amountCents / 100).toFixed(2));
  if (p.ref) sp.set("ref", p.ref);
  if (p.sgo) sp.set("sgo", p.sgo);
  return sp.toString();
}

export function hasPrefill(p: Prefill): boolean {
  return Boolean(p.vendor || p.url || p.amountCents !== undefined || p.ref || p.sgo);
}
