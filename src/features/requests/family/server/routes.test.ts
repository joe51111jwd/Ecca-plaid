/**
 * The family's request upload routes on the embedded database. Every organization, family and file is SYNTHETIC.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTestNow } from "@/lib/clock";
import type { User } from "@/server/auth";
import { baseDraft, makeAcceptingSgo, makeTestFamily, REQ_TEST_NOW, SYNTHETIC_PDF } from "@/server/requests/test-support";
import { createDraft, getFamilyRequest } from "@/server/requests";
import { useTestDb } from "../../../../../tests/helpers/db";

// The signed-in person is read from cookies; here it is whoever the test says.
const signedIn: { user: User | null } = { user: null };
vi.mock("@/features/intake/server/session", () => ({ getFamilyUser: async () => signedIn.user }));

const { handleRequestDocumentUpload, handleReceiptUpload } = await import("./routes");

const ORIGIN = "http://localhost:3000";

function upload(path: string, body: BodyInit | null, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`${ORIGIN}${path}`, { method: "POST", body, headers: { origin: ORIGIN, ...headers }, duplex: "half" } as ConstructorParameters<typeof NextRequest>[1]);
}

function pdfForm(kind = "invoice"): FormData {
  const f = new FormData();
  f.set("kind", kind);
  f.set("lang", "en");
  f.set("file", new File([new Uint8Array(SYNTHETIC_PDF)], "synthetic-invoice.pdf", { type: "application/pdf" }));
  return f;
}

describe("family request upload routes", () => {
  useTestDb();
  beforeEach(() => {
    setTestNow(REQ_TEST_NOW);
    signedIn.user = null;
  });
  afterEach(() => {
    setTestNow(null);
    vi.restoreAllMocks();
  });

  it("refuses a signed-out upload before reading any of its body", async () => {
    // Regression: the body (up to the upload cap) was buffered before the session was checked.
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
    });
    for (const handler of [handleRequestDocumentUpload, handleReceiptUpload]) {
      pulled = 0;
      const res = await handler(upload("/family/requests/req_x/documents?lang=es", endless, { "content-type": "multipart/form-data; boundary=x" }), "req_x");
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ ok: false, error: { code: "unauthenticated" } });
      expect(pulled).toBeLessThanOrEqual(1);
    }
  });

  it("refuses a cross-site post", async () => {
    const res = await handleRequestDocumentUpload(upload("/family/requests/req_x/documents", pdfForm(), { origin: "https://evil.example" }), "req_x");
    expect(res.status).toBe(403);
  });

  it("attaches a file for the signed-in family and answers not found to another household", async () => {
    const sgo = await makeAcceptingSgo("Upload Route Synthetic Fund");
    const family = await makeTestFamily();
    const draft = await createDraft(baseDraft(family, sgo), family.actor);

    const stranger = await makeTestFamily("stranger-upload@example.com");
    signedIn.user = { id: stranger.userId } as User;
    const refused = await handleRequestDocumentUpload(upload(`/family/requests/${draft.id}/documents`, pdfForm()), draft.id);
    expect(refused.status).toBe(404);

    signedIn.user = { id: family.userId } as User;
    const badKind = await handleRequestDocumentUpload(upload(`/family/requests/${draft.id}/documents`, pdfForm("payment_proof")), draft.id);
    expect(badKind.status).toBe(422);

    const ok = await handleRequestDocumentUpload(upload(`/family/requests/${draft.id}/documents`, pdfForm()), draft.id);
    expect(ok.status).toBe(201);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toMatchObject({ ok: true, data: { duplicate: false, filename: "synthetic-invoice.pdf" } });
    expect((await getFamilyRequest(draft.id, family.actor)).documents.map((d) => d.kind)).toEqual(["invoice"]);
  });
});
