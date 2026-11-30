/**
 * Route handlers for files on a family's request (server actions cap bodies at 1 MB, so files go to routes):
 *  - POST /family/requests/{id}/documents  `file`, `kind` (invoice, quote, receipt, other), `lang`
 *  - POST /family/requests/{id}/receipt    `file`, `amountCents`, `lang`
 * Same-origin only, body read with a cap, the signed-in person checked by the requests service. Answers JSON in the
 * shape the upload panels read: { ok: true, data } or { ok: false, error: { code, message, fields? } }.
 */
import { NextResponse, type NextRequest } from "next/server";
import { parseLocale, type Locale } from "@/i18n";
import { requestInfoFromHeaders } from "@/server/audit";
import { addRequestDocument, submitReceipt } from "@/server/requests";
import { MAX_UPLOAD_BYTES } from "@/server/storage";
import { isSameOriginRequest, readBodyWithin } from "@/features/intake/server/routes";
import { getFamilyUser } from "@/features/intake/server/session";
import { UPLOAD_OVERHEAD_BYTES } from "@/features/intake/policy";
import { requestCopy } from "../copy";
import { localizeRequestError, requestFailure, type RequestActionFailure } from "../errors";
import { parseReceiptAmount } from "../forms";

const PRIVATE_HEADERS = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } as const;
const STATUS_BY_CODE: Record<string, number> = { validation_failed: 422, unauthenticated: 401, forbidden: 403, not_found: 404, conflict: 409, gone: 410, rate_limited: 429, bad_request: 400 };
/** The kinds a family may attach (the requests service's REQUEST_DOCUMENT_KINDS). */
export const FAMILY_DOCUMENT_KINDS = ["invoice", "quote", "receipt", "other"] as const;
type FamilyDocumentKind = (typeof FAMILY_DOCUMENT_KINDS)[number];

export interface UploadOk {
  ok: true;
  data: { documentId: string; duplicate: boolean; filename: string };
}

function json(body: UploadOk | RequestActionFailure, status: number): NextResponse {
  return NextResponse.json(body, { status, headers: PRIVATE_HEADERS });
}

function fail(f: RequestActionFailure): NextResponse {
  return json(f, STATUS_BY_CODE[f.error.code] ?? 500);
}

/** Reads the multipart body with a size cap; a failure response or the form, the file, and the language. */
async function readUpload(request: NextRequest): Promise<{ response: NextResponse } | { form: FormData; file: File; locale: Locale; userId: string }> {
  const queryLocale = parseLocale(request.nextUrl.searchParams.get("lang")) ?? "en";
  const t = requestCopy(queryLocale);
  if (!isSameOriginRequest(request)) return { response: fail(requestFailure("forbidden", t.errors.generic)) };
  // Signed in before the body is read: nobody without a session can make the server buffer an upload.
  const user = await getFamilyUser("page");
  if (!user) return { response: fail(requestFailure("unauthenticated", t.errors.signInAgain)) };
  const limit = MAX_UPLOAD_BYTES + UPLOAD_OVERHEAD_BYTES;
  const declared = Number(request.headers.get("content-length") ?? "0");
  const tooLarge = () => ({ response: json(requestFailure("validation_failed", t.errors.fields.file!, { file: t.errors.fields.file! }), 413) });
  if (Number.isFinite(declared) && declared > limit) return tooLarge();
  let form: FormData;
  try {
    const body = await readBodyWithin(request, limit);
    if (body === null) return tooLarge();
    form = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return { response: fail(requestFailure("bad_request", t.errors.generic)) };
  }
  const locale = parseLocale(form.get("lang")) ?? queryLocale;
  const tl = requestCopy(locale);
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return { response: fail(requestFailure("validation_failed", tl.errors.fields.file!, { file: tl.errors.fields.file! })) };
  if (file.size > MAX_UPLOAD_BYTES) return tooLarge();
  return { form, file, locale, userId: user.id };
}

export async function handleRequestDocumentUpload(request: NextRequest, requestId: string): Promise<NextResponse> {
  const read = await readUpload(request);
  if ("response" in read) return read.response;
  const t = requestCopy(read.locale);
  const kind = read.form.get("kind");
  if (typeof kind !== "string" || !(FAMILY_DOCUMENT_KINDS as readonly string[]).includes(kind)) return fail(requestFailure("validation_failed", t.documents.chooseKind, { kind: t.errors.fields.kind! }));
  try {
    const result = await addRequestDocument(
      requestId,
      { kind: kind as FamilyDocumentKind, bytes: new Uint8Array(await read.file.arrayBuffer()), filename: read.file.name, contentType: read.file.type },
      { userId: read.userId, request: requestInfoFromHeaders(request.headers) },
    );
    return json({ ok: true, data: { documentId: result.document.id, duplicate: result.duplicate, filename: result.document.filename } }, result.duplicate ? 200 : 201);
  } catch (e) {
    return fail(localizeRequestError(e, read.locale));
  }
}

export async function handleReceiptUpload(request: NextRequest, requestId: string): Promise<NextResponse> {
  const read = await readUpload(request);
  if ("response" in read) return read.response;
  const amount = parseReceiptAmount(read.form, read.locale);
  if (!amount.ok) return fail(requestFailure("validation_failed", Object.values(amount.fields)[0]!, amount.fields));
  try {
    const receipt = await submitReceipt(
      requestId,
      { bytes: new Uint8Array(await read.file.arrayBuffer()), filename: read.file.name, contentType: read.file.type, amountCents: amount.data },
      { userId: read.userId, request: requestInfoFromHeaders(request.headers) },
    );
    return json({ ok: true, data: { documentId: receipt.documentId, duplicate: false, filename: read.file.name } }, 201);
  } catch (e) {
    return fail(localizeRequestError(e, read.locale));
  }
}
