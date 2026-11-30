/**
 * What a family entered in wizard steps 1 and 2 before the saved draft exists ("pending request"), and how it is
 * sealed into cookies. The value is compressed, encrypted under its own purpose key (AES-256-GCM) and split into
 * cookie-sized chunks, so it is unreadable and tamper-evident on the device; it is bound to the signed-in person and
 * their household and is discarded when either does not match. Pure (crypto only, no Next imports), so it is tested
 * on its own; ./server/pending-cookie.ts reads and writes the cookies.
 */
import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";
import { z } from "zod";
import { REQUEST_CATEGORIES, VENDOR_KINDS, type Mode, type RequestCategory, type VendorKind } from "@/db/schema";
import { decryptField, encryptField } from "@/lib/crypto";
import { MAX_REQUEST_CENTS, REQUEST_LIMITS } from "@/server/requests";
import { VENDOR_LIMITS } from "@/server/vendors";
import { hasPrefill, type Prefill } from "./prefill";

/** Cookie name prefix; chunks are `${PENDING_COOKIE}.0`, `.1`, … */
export const PENDING_COOKIE = "ecca_apply_pending";
/** Characters per cookie chunk (browsers keep about 4096 bytes per cookie, name and attributes included). */
export const PENDING_CHUNK_CHARS = 3800;
/** Most chunks; a sealed value that needs more is refused (it cannot happen within the field limits, see the tests). */
export const PENDING_MAX_CHUNKS = 3;
/** POLICY: how long the unsaved steps stay on the device (the saved draft then follows DRAFT_EXPIRY_DAYS). */
export const PENDING_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;
const PURPOSE = "apply-pending.v1";

export type PendingVendor = { kind: "picked"; vendorId: string; name: string; vendorKind: VendorKind } | { kind: "new"; name: string; vendorKind: VendorKind; website: string | null; contactEmail: string | null };

export interface PendingExpense {
  category: RequestCategory;
  description: string;
  amountCents: number;
  servicePeriodStart: string | null;
  servicePeriodEnd: string | null;
  vendorReference: string | null;
  alreadyPaid: boolean;
  chargedByStudentSchool: boolean;
}

export interface PendingRequest {
  v: 1;
  /** The signed-in person and household it belongs to. */
  userId: string;
  householdId: string;
  mode: Mode;
  studentMemberId: string | null;
  vendor: PendingVendor | null;
  expense: PendingExpense | null;
  prefill: Prefill;
}

const id = z.string().min(1).max(128);
const text = (max: number) => z.string().max(max * 4);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const pendingSchema = z.strictObject({
  v: z.literal(1),
  userId: id,
  householdId: id,
  mode: z.enum(["test", "live"]),
  studentMemberId: id.nullable(),
  vendor: z
    .discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("picked"), vendorId: id, name: text(VENDOR_LIMITS.name.max), vendorKind: z.enum(VENDOR_KINDS as [VendorKind, ...VendorKind[]]) }),
      z.strictObject({
        kind: z.literal("new"),
        name: text(VENDOR_LIMITS.name.max),
        vendorKind: z.enum(VENDOR_KINDS as [VendorKind, ...VendorKind[]]),
        website: text(VENDOR_LIMITS.websiteUrl).nullable(),
        contactEmail: text(VENDOR_LIMITS.email).nullable(),
      }),
    ])
    .nullable(),
  expense: z
    .strictObject({
      category: z.enum(REQUEST_CATEGORIES as [RequestCategory, ...RequestCategory[]]),
      description: text(REQUEST_LIMITS.description.max),
      amountCents: z.number().int().positive().max(MAX_REQUEST_CENTS),
      servicePeriodStart: isoDate.nullable(),
      servicePeriodEnd: isoDate.nullable(),
      vendorReference: text(REQUEST_LIMITS.vendorReference).nullable(),
      alreadyPaid: z.boolean(),
      chargedByStudentSchool: z.boolean(),
    })
    .nullable(),
  prefill: z.strictObject({
    vendor: z.string().max(VENDOR_LIMITS.name.max * 4).optional(),
    url: z.string().max(VENDOR_LIMITS.websiteUrl).optional(),
    host: z.string().max(VENDOR_LIMITS.websiteUrl).optional(),
    amountCents: z.number().int().positive().max(MAX_REQUEST_CENTS).optional(),
    ref: z.string().max(REQUEST_LIMITS.vendorReference * 4).optional(),
    sgo: z.string().max(80).optional(),
  }),
});

export function emptyPending(userId: string, householdId: string, mode: Mode, prefill: Prefill = {}): PendingRequest {
  return { v: 1, userId, householdId, mode, studentMemberId: null, vendor: null, expense: null, prefill };
}

/**
 * The pending request with a newer deep link's prefill, when that link carries one. A family that comes back through
 * another provider's link keeps the steps it already did, but the new link's details (shown to confirm on /apply)
 * replace the old link's instead of being silently dropped. A link with no prefill leaves the stored one as it was.
 */
export function withPrefill(p: PendingRequest, prefill: Prefill): PendingRequest {
  return hasPrefill(prefill) ? { ...p, prefill } : p;
}

/** Seals a pending request into cookie chunks. Throws if it would not fit (never within the field limits). */
export function sealPending(p: PendingRequest): string[] {
  const checked = pendingSchema.parse(p);
  const packed = Buffer.from(deflateSync(strToU8(JSON.stringify(checked)), { level: 9 })).toString("base64url");
  const sealed = encryptField(packed, PURPOSE);
  const chunks: string[] = [];
  for (let i = 0; i < sealed.length; i += PENDING_CHUNK_CHARS) chunks.push(sealed.slice(i, i + PENDING_CHUNK_CHARS));
  if (chunks.length > PENDING_MAX_CHUNKS) throw new Error("The pending request is too large for its cookies.");
  return chunks;
}

/**
 * Opens cookie chunks (in order) into a pending request for this person and household, or null when they are
 * missing, tampered with, from another key, malformed, or belong to someone else.
 */
export function openPending(chunks: ReadonlyArray<string | undefined>, owner: { userId: string; householdId: string }): PendingRequest | null {
  const parts: string[] = [];
  for (const c of chunks.slice(0, PENDING_MAX_CHUNKS)) {
    if (!c) break;
    parts.push(c);
  }
  if (parts.length === 0) return null;
  const sealed = parts.join("");
  // The GCM tag must be the full 16 bytes (22 base64url characters): a shortened tag is easier to forge.
  const tag = sealed.slice(sealed.lastIndexOf(".") + 1);
  if (tag.length !== 22) return null;
  try {
    const packed = decryptField(sealed, PURPOSE);
    const json = strFromU8(inflateSync(Buffer.from(packed, "base64url")));
    const parsed = pendingSchema.safeParse(JSON.parse(json));
    if (!parsed.success) return null;
    const value = parsed.data as PendingRequest;
    if (value.userId !== owner.userId || value.householdId !== owner.householdId) return null;
    return value;
  } catch {
    return null;
  }
}
