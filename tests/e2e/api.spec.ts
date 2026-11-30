/**
 * The developer quickstart with a real key: an SGO creates a test key on /sgo/developers, registers a webhook
 * endpoint through the API, creates a verification, reads it back, cancels it, and the cancellation reaches a local
 * listener as a Standard Webhooks request whose signature verifies with the endpoint's secret. Then the read-only
 * purchase-request endpoints (GET /api/v1/requests and /requests/{id}) on a request a family sent.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { syntheticInvoicePdf } from "../../scripts/seed";
import { createTestKey, danaSample, drainJobs, familyAppliesAtVendor, newSgo, sgoAcceptsRequests, tag } from "./helpers";

interface Received {
  headers: IncomingHttpHeaders;
  body: string;
}

function listen(): Promise<{ server: Server; port: number; received: Received[] }> {
  const received: Received[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      received.push({ headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: (server.address() as AddressInfo).port, received })));
}

/** Standard Webhooks, symmetric: base64(HMAC-SHA256(base64decode(secret without "whsec_"), `${id}.${ts}.${body}`)). */
function signatureValid(secret: string, headers: IncomingHttpHeaders, body: string): boolean {
  const id = String(headers["webhook-id"] ?? "");
  const ts = String(headers["webhook-timestamp"] ?? "");
  const expected = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${ts}.${body}`).digest();
  return String(headers["webhook-signature"] ?? "")
    .split(" ")
    .some((part) => {
      const [version, sig] = part.split(",");
      const given = Buffer.from(sig ?? "", "base64");
      return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
    });
}

test("API quickstart: create → get → cancel → signed webhook delivered", async ({ page, playwright }) => {
  await newSgo(page, "API Scholarship Fund");
  const key = await createTestKey(page, `Quickstart ${tag()}`);
  const { server, port, received } = await listen();
  const api = await playwright.request.newContext({ baseURL: new URL(page.url()).origin, extraHTTPHeaders: { Authorization: `Bearer ${key}` } });
  try {
    // Without a key, nothing.
    const anonymous = await playwright.request.newContext({ baseURL: new URL(page.url()).origin });
    expect((await anonymous.get("/api/v1/verifications")).status()).toBe(401);
    await anonymous.dispose();

    const endpoint = await api.post("/api/v1/webhook_endpoints", { data: { url: `http://localhost:${port}/hook`, description: "e2e listener", event_types: ["verification.canceled"] } });
    expect(endpoint.status()).toBe(201);
    const { secret } = (await endpoint.json()) as { secret: string };
    expect(secret).toMatch(/^whsec_/);

    const ref = `API-${tag()}`;
    const created = await api.post("/api/v1/verifications", { data: { external_ref: ref, student: { first_name: "Riley", last_name: "Synthetic" } }, headers: { "Idempotency-Key": `e2e-${ref}` } });
    expect(created.status()).toBe(201);
    const v = (await created.json()) as { id: string; status: string; provisional: boolean; family_url: string; mode: string };
    expect(v).toMatchObject({ status: "pending", provisional: true, mode: "test" });
    expect(v.family_url).toMatch(/\/v\//);

    const read = await api.get(`/api/v1/verifications/${v.id}`);
    expect(read.ok()).toBeTruthy();
    const readBody = (await read.json()) as Record<string, unknown>;
    expect(readBody).toMatchObject({ id: v.id, external_ref: ref, status: "pending" });
    // The family link is a credential: returned once at creation, never in a read.
    expect(readBody.family_url).toBeUndefined();

    const listed = (await (await api.get(`/api/v1/verifications?external_ref=${ref}`)).json()) as { data: Array<{ id: string }> };
    expect(listed.data.map((x) => x.id)).toEqual([v.id]);

    const canceled = await api.post(`/api/v1/verifications/${v.id}/cancel`, { data: {} });
    expect(canceled.ok()).toBeTruthy();
    expect(((await canceled.json()) as { status: string }).status).toBe("canceled");

    await expect(async () => {
      await drainJobs(page.request);
      expect(received.length).toBeGreaterThan(0);
    }).toPass({ timeout: 30_000 });
    const delivery = received[0]!;
    expect(signatureValid(secret, delivery.headers, delivery.body)).toBe(true);
    expect(signatureValid("whsec_" + Buffer.from("not-the-secret-not-the-secret-00").toString("base64"), delivery.headers, delivery.body)).toBe(false);
    const event = JSON.parse(delivery.body) as { type: string; data?: { id?: string; object?: { id?: string } } };
    expect(event.type).toBe("verification.canceled");
    expect(JSON.stringify(event)).toContain(v.id);

    // The delivery is logged on the dashboard.
    await page.goto("/sgo/developers");
    await expect(page.getByRole("table", { name: "Recent deliveries" }).getByText("verification.canceled").first()).toBeVisible();
  } finally {
    await api.dispose();
    server.close();
  }
});

test("API: purchase requests are listed and read by the SGO's key, with ids and amounts only", async ({ page, browser, playwright }, testInfo) => {
  test.setTimeout(4 * 60_000);
  const t = tag();
  const sgo = await newSgo(page, "API Requests Fund");
  await sgoAcceptsRequests(page);
  const key = await createTestKey(page, `Requests ${t}`);
  const origin = new URL(page.url()).origin;

  // A family sends one request (SYNTHETIC invoice) to this SGO.
  const familyContext = await browser.newContext();
  const fam = await familyContext.newPage();
  const family = danaSample();
  const invoice = testInfo.outputPath(`SYNTHETIC_invoice_${t}.pdf`);
  writeFileSync(
    invoice,
    await syntheticInvoicePdf({ vendorName: `API Tutors ${t} (synthetic)`, vendorAddress: "Houston, TX (fictional)", invoiceNumber: `API-${t}`, issuedOn: "2026-11-20", billTo: "Dana Sample", student: "Riley Sample", lines: [{ description: "Tutoring", amountCents: 25_000 }] }),
  );
  const requestId = await familyAppliesAtVendor(fam, family, {
    vendor: { name: `API Tutors ${t} (synthetic)`, kind: "Tutoring", website: `api-tutors-${t}.example.com` },
    amount: "250",
    description: "Five tutoring sessions (synthetic)",
    category: "Academic tutoring",
    reference: `API-${t}`,
    sgoName: sgo.name,
    invoice,
  });
  await familyContext.close();

  const anonymous = await playwright.request.newContext({ baseURL: origin });
  expect((await anonymous.get("/api/v1/requests")).status()).toBe(401);
  expect((await anonymous.get(`/api/v1/requests/${requestId}`)).status()).toBe(401);
  await anonymous.dispose();

  const api = await playwright.request.newContext({ baseURL: origin, extraHTTPHeaders: { Authorization: `Bearer ${key}` } });
  try {
    const list = await api.get("/api/v1/requests");
    expect(list.ok()).toBeTruthy();
    const page1 = (await list.json()) as { object: string; data: Array<Record<string, unknown>>; has_more: boolean };
    expect(page1).toMatchObject({ object: "list", has_more: false });
    expect(page1.data.map((r) => r.id)).toEqual([requestId]);

    const one = await api.get(`/api/v1/requests/${requestId}`);
    expect(one.ok()).toBeTruthy();
    const body = (await one.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      id: requestId,
      object: "purchase_request",
      livemode: false,
      status: "in_review",
      category: "academic_tutoring",
      amount_usd: "250.00",
      approved_amount_usd: null,
      paid_amount_usd: null,
      route: null,
      vendor_reference: `API-${t}`,
      vendor: { name: `API Tutors ${t} (synthetic)`, website_host: `api-tutors-${t}.example.com` },
    });
    expect(body.verification_id).toMatch(/^ver_/);
    expect(body).toEqual(page1.data[0]);
    // Ids, amounts, status and route only: no names, description, documents, email or income.
    const text = JSON.stringify(body);
    for (const secret of ["Dana", "Riley", "Sample", family.email, "Five tutoring sessions", "100 Fixture Lane", ".pdf"]) expect(text).not.toContain(secret);

    // Filters: by status and by vendor.
    expect(((await (await api.get("/api/v1/requests?status=in_review")).json()) as { data: unknown[] }).data).toHaveLength(1);
    expect(((await (await api.get("/api/v1/requests?status=approved")).json()) as { data: unknown[] }).data).toEqual([]);
    const vendorId = (body.vendor as { id: string }).id;
    expect(((await (await api.get(`/api/v1/requests?vendor_id=${vendorId}`)).json()) as { data: unknown[] }).data).toHaveLength(1);
    // Validation and not-found.
    expect((await api.get("/api/v1/requests?status=draft")).status()).toBe(422);
    expect((await api.get("/api/v1/requests?status=paid-ish")).status()).toBe(422);
    expect((await api.get("/api/v1/requests?limit=0")).status()).toBe(422);
    expect((await api.get(`/api/v1/requests/req_${"x".repeat(22)}`)).status()).toBe(404);
    // Read-only: no way to create or change a request through the API.
    expect((await api.post("/api/v1/requests", { data: {} })).status()).toBe(405);
  } finally {
    await api.dispose();
  }
});
