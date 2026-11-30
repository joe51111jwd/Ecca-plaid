/**
 * Normalization of the untrusted vendor details a family types. Pure functions: nothing here touches the network
 * (a website is parsed, never fetched) or the database.
 */

/** POLICY: lengths of the vendor fields a family may type (sources are silent; these keep display text sane). */
export const VENDOR_LIMITS = {
  name: { min: 2, max: 120 },
  city: 80,
  websiteUrl: 300,
  email: 254,
  phoneDigits: { min: 10, max: 15 },
  statusNote: 1000,
  basis: { min: 3, max: 1000 },
  searchQuery: { min: 2, max: 80 },
} as const;

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/;

/** True when the text holds control, zero-width or bidirectional-override characters (tabs and newlines excepted). */
export function hasUnsafeChars(value: string): boolean {
  return CONTROL.test(value);
}

/** Single-line display text: whitespace collapsed and trimmed. */
export function cleanLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/** Length in user-visible code points (an emoji counts once). */
export function charLength(value: string): number {
  return Array.from(value).length;
}

/**
 * Common business-form words dropped from the dedupe key, so "Bright Minds Tutoring, LLC" and "Bright Minds
 * Tutoring" are recognized as the same vendor in the same State. Words that describe the service ("tutoring",
 * "academy") are kept: they distinguish real vendors.
 */
const LEGAL_SUFFIXES = new Set(["llc", "l l c", "inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "pllc", "lp", "llp", "pc"]);

/**
 * Dedupe key for a vendor name: lower-case, accents removed, "&" read as "and", punctuation dropped, whitespace
 * collapsed, a leading "the" and trailing legal-form words removed. Never empty for a valid name (falls back to the
 * plain lower-cased form).
 */
export function normalizeVendorName(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const words = base.split(" ").filter((w) => w.length > 0);
  if (words[0] === "the" && words.length > 1) words.shift();
  while (words.length > 1 && LEGAL_SUFFIXES.has(words[words.length - 1]!)) words.pop();
  const key = words.join(" ");
  return key.length > 0 ? key : cleanLine(name).toLowerCase();
}

export interface ParsedWebsite {
  /** Normalized URL (scheme, lower-case host, path; no credentials, no fragment). */
  url: string;
  /** Lower-case host without a leading "www.". */
  host: string;
}

/**
 * Parses a website a family typed. Accepts http and https only (a bare "example.com" is read as https), refuses
 * credentials, IP addresses, single-label and local hosts and anything over the length limit. Returns null when the
 * input is not a usable public web address. The address is NEVER fetched.
 */
export function parseWebsite(raw: string): ParsedWebsite | null {
  const v = raw.trim();
  if (v.length === 0 || v.length > VENDOR_LIMITS.websiteUrl || hasUnsafeChars(v) || /\s/.test(v)) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (url.port !== "") return null;
  const hostname = url.hostname.toLowerCase();
  // IP literals and internal names are not a vendor's public website.
  if (hostname.startsWith("[") || /^\d+(\.\d+){3}$/.test(hostname)) return null;
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(hostname)) return null;
  const tld = hostname.slice(hostname.lastIndexOf(".") + 1);
  if (!/^[a-z]{2,63}$|^xn--[a-z0-9-]{1,59}$/.test(tld) || ["local", "localhost", "internal", "invalid", "test", "example"].includes(tld)) return null;
  url.hash = "";
  const host = hostname.startsWith("www.") && hostname.split(".").length > 2 ? hostname.slice(4) : hostname;
  const normalized = url.toString();
  if (normalized.length > VENDOR_LIMITS.websiteUrl) return null;
  return { url: normalized, host };
}

/** Lower-cased email when it has the plain shape of an address (one "@", a dotted domain, no spaces); else null. */
export function normalizeEmail(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  if (v.length === 0 || v.length > VENDOR_LIMITS.email || hasUnsafeChars(v)) return null;
  return /^[^\s@"<>(),;:\\[\]]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(v) ? v : null;
}

/**
 * Digits of a phone number. A US number written with a leading 1 keeps its 10 digits. Null when the result is not
 * between the length limits.
 */
export function normalizePhone(raw: string): string | null {
  if (hasUnsafeChars(raw) || !/^[\d\s()+.\-]+$/.test(raw.trim())) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  return digits.length >= VENDOR_LIMITS.phoneDigits.min && digits.length <= VENDOR_LIMITS.phoneDigits.max ? digits : null;
}

/** Escapes LIKE wildcards so a family's search text is matched literally. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}
