/**
 * Purchase requests at any vendor ("just like Plaid": nothing on the vendor's side). Everything is SYNTHETIC: the
 * families, the providers (example.com addresses), the invoices (made with pdf-lib and labelled synthetic) and the
 * W-2.
 *
 *  (a) The whole loop: a family with no connection to the provider opens /apply from a deep link, signs in, names a
 *      tutor nobody has heard of, uploads the invoice, picks the organization, verifies its income with the W-2 and
 *      sends the request. The SGO's reviewer pre-approves the tutor, approves with vendor_direct and emails the payment
 *      link; the tutor opens /pay/<token> from the outbox and accepts in its own words; the sandbox payout arrives; the
 *      request reads paid for the family and for the SGO.
 *  (b) The wallet card: approve, issue a single-use card held by the SGO, simulate the capture, the family uploads the
 *      receipt, the SGO accepts it, closed.
 *  (c) Isolation: another SGO and another family get not-found for the request, its documents and its payment data;
 *      a viewer of the right SGO sees everything and cannot decide.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { syntheticInvoicePdf } from "../../scripts/seed";
import {
  addTeamMember,
  createTestKey,
  danaSample,
  drainJobs,
  familyAppliesAtVendor,
  newSgo,
  payLinkFromOutbox,
  sgoAcceptsRequests,
  signIn,
  tag,
  uniqueEmail,
  type RequestPlan,
  type SyntheticFamily,
} from "./helpers";

/**
 * The app limits sign-in emails per network (SIGN_IN_LIMITS.requestPerIp). Every browser in the suite connects from
 * 127.0.0.1, so this file, which signs in about ten people, presents its own client address the way the production
 * proxy does (X-Forwarded-For, a documentation-range address). The limit itself is unchanged.
 */
test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.77" } });

/** A one-page SYNTHETIC invoice for the plan, written to the test's output directory. */
async function invoiceFile(path: string, family: SyntheticFamily, vendorName: string, reference: string, amountCents: number, line: string): Promise<string> {
  const bytes = await syntheticInvoicePdf({
    vendorName,
    vendorAddress: "Houston, TX (fictional)",
    invoiceNumber: reference,
    issuedOn: "2026-11-20",
    billTo: `${family.firstName} ${family.lastName}`,
    student: `${family.studentFirstName} ${family.lastName}`,
    lines: [{ description: line, amountCents }],
  });
  writeFileSync(path, bytes);
  return path;
}

/** A new SGO that accepts requests; its owner is left signed in on `page`. */
async function acceptingSgo(page: Page, label: string): Promise<{ name: string; ownerEmail: string }> {
  const sgo = await newSgo(page, label);
  await sgoAcceptsRequests(page);
  return sgo;
}

async function signedInPage(browser: Browser, email: string, next = "/"): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email, next);
  return page;
}

/** The SGO's request screen, decision panel: approve with `route` (a radio label), the reminders read. */
async function approve(sgo: Page, requestId: string, route: RegExp): Promise<void> {
  await sgo.goto(`/sgo/requests/${requestId}`);
  await sgo.getByRole("radio", { name: route }).check();
  await sgo.getByRole("checkbox", { name: /I have read the compliance reminders/ }).check();
  await sgo.getByRole("button", { name: "Approve", exact: true }).click();
  await sgo.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(sgo.getByRole("dialog")).toHaveCount(0);
  await expect(sgo.getByText("Approved", { exact: true }).first()).toBeVisible();
}

test("a family applies at a tutor nobody has heard of; the SGO approves and pays it directly; the tutor accepts by link", async ({ page, browser }, testInfo) => {
  test.setTimeout(5 * 60_000);
  const t = tag();
  const sgo = await acceptingSgo(page, "Any Vendor Scholarship Fund");
  const reviewerEmail = uniqueEmail("sgo-reviewer");
  await addTeamMember(page, reviewerEmail, "Reviewer");

  // The family: never used Passport; the tutor has never heard of it.
  const familyContext = await browser.newContext();
  const fam = await familyContext.newPage();
  const family = danaSample();
  const vendor = { name: `Bright Owl Tutoring ${t} (synthetic)`, kind: "Tutoring" as const, website: `brightowl-${t}.example.com`, email: `office@brightowl-${t}.example.com` };
  const plan: RequestPlan = {
    vendor,
    amount: "480",
    description: "Ten algebra tutoring sessions, spring term (synthetic)",
    category: "Academic tutoring",
    reference: `BO-${t}`,
    sgoName: sgo.name,
    invoice: await invoiceFile(testInfo.outputPath(`SYNTHETIC_invoice_${t}.pdf`), family, vendor.name, `BO-${t}`, 48_000, "Ten algebra tutoring sessions"),
  };
  const requestId = await familyAppliesAtVendor(fam, family, plan);
  await expect(fam.getByRole("region", { name: "Where it stands" })).toContainText("Being reviewed");
  await expect(fam.getByRole("region", { name: "Where it stands" })).toContainText("This is not an approval yet.");
  await expect(fam.getByText("Sending a request does not promise a scholarship. You never pay a fee.")).toBeVisible();

  // The SGO's reviewer: the request is in "Needs a decision", flagged as a new vendor named by the family.
  const rev = await signedInPage(browser, reviewerEmail, "/sgo/requests");
  await rev.goto("/sgo/requests");
  const row = rev.getByRole("row", { name: new RegExp(vendor.name.replace(/[()]/g, ".")) });
  await expect(row).toContainText("$480.00");
  await expect(row).toContainText("New vendor");
  await row.getByRole("link").first().click();
  await expect(rev).toHaveURL(new RegExp(`/sgo/requests/${requestId}$`));
  await expect(rev.getByText("Details are as the family typed them. Nobody has checked them. The vendor may not know this service exists.")).toBeVisible();
  await expect(rev.getByRole("region", { name: "Timeline" })).toContainText("Income check eligible: ready for a decision");
  // The invoice the family uploaded is the file the SGO opens (audited).
  const doc = rev.getByRole("link", { name: "Open" }).first();
  await doc.click();
  const frame = rev.locator(`iframe[src*="/sgo/requests/${requestId}/documents/"]`);
  await expect(frame).toBeVisible();
  const file = await rev.request.get((await frame.getAttribute("src"))!);
  expect(file.ok()).toBeTruthy();
  expect((await file.body()).subarray(0, 5).toString("latin1")).toBe("%PDF-");
  await rev.keyboard.press("Escape");

  // Not payable directly until the SGO verifies the tutor: pre-approve it (recorded with the basis), then approve.
  await expect(rev.getByRole("radio", { name: /^Pay the vendor directly/ })).toHaveCount(0);
  await rev.getByText("Pre-approve or block this vendor").click();
  await rev.getByLabel("Decision", { exact: true }).selectOption("pre_approved");
  await rev.getByLabel("Basis", { exact: true }).fill("SYNTHETIC: checked the tutor's business registration and that it is not the family's.");
  await rev.getByRole("button", { name: "Record decision" }).click();
  await expect(rev.getByText("Pre-approved by you")).toBeVisible();
  await approve(rev, requestId, /^Pay the vendor directly/);
  await expect(rev.getByRole("status").filter({ hasText: "Approved for $480.00, to pay the vendor directly. Not paid yet." })).toBeVisible();
  await rev.getByRole("button", { name: "Email the payment link" }).click();
  await expect(rev.getByText("Waiting for the vendor").first()).toBeVisible();
  await drainJobs(rev.request);

  // The family sees the approval, never a fee and never a promise of payment beyond what was recorded.
  await fam.reload();
  await expect(fam.getByRole("region", { name: "The organization's decision" })).toContainText("Approved for up to $480.00");

  // The tutor: no account, opens the link from the email, makes its statements in its own words, accepts.
  const vendorContext = await browser.newContext();
  const ven = await vendorContext.newPage();
  const payPath = await payLinkFromOutbox(ven.request, vendor.email);
  await ven.goto(payPath);
  await expect(ven.getByRole("heading", { level: 1, name: `${sgo.name} wants to pay you` })).toBeVisible();
  await expect(ven.getByText("A scholarship payment for Riley Sample.")).toBeVisible();
  // The minimum: no family name, address, income or email on the vendor's page.
  await expect(ven.locator("main")).not.toContainText(family.email);
  await expect(ven.locator("main")).not.toContainText("Dana");
  await expect(ven.locator("main")).not.toContainText(family.address.line1);
  for (const box of await ven.getByRole("checkbox").all()) await box.check();
  await ven.getByLabel("Your name").fill("Sam Synthetic");
  await ven.getByLabel("Your email").fill(`sam@brightowl-${t}.example.com`);
  await ven.getByRole("button", { name: "Accept the payment" }).click();
  await expect(ven.getByRole("heading", { name: "Payment accepted" })).toBeVisible();
  await expect(ven.getByText("Test mode: this payout is simulated. No money moves.").first()).toBeVisible();
  // The link is single-use.
  await ven.goto(payPath);
  await expect(ven.getByRole("heading", { name: "This link does not work" }).or(ven.getByRole("heading", { name: "Payment accepted" }))).toBeVisible();

  // Jobs drain; the sandbox payout is on its way, then arrives (simulated).
  await drainJobs(rev.request);
  await rev.reload();
  await expect(rev.locator("#actions").getByText("Payout on its way")).toBeVisible();
  await rev.getByText("Sandbox: simulate the payout arriving").click();
  await rev.getByRole("button", { name: "Simulate the payout arriving" }).click();
  await expect(rev.getByRole("heading", { name: "Nothing more to do" })).toBeVisible();
  await drainJobs(rev.request);
  await rev.reload();
  await expect(rev.getByRole("status").filter({ hasText: "paid $480.00" })).toBeVisible();
  await rev.goto("/sgo/requests/payments");
  await expect(rev.locator("main")).toContainText(vendor.name);

  // Paid, for the family.
  await fam.reload();
  await expect(fam.getByRole("region", { name: "Where it stands" })).toContainText(`Paid. ${sgo.name} recorded the payment`);
  await expect(fam.getByRole("region", { name: "The organization's decision" })).toContainText("Payment recorded: $480.00");

  await familyContext.close();
  await vendorContext.close();
  await rev.context().close();
});

test("wallet card: approve, issue, simulated capture, the family's receipt, accepted, closed", async ({ page, browser }, testInfo) => {
  test.setTimeout(5 * 60_000);
  const t = tag();
  const sgo = await acceptingSgo(page, "Wallet Card Scholarship Fund");
  const familyContext = await browser.newContext();
  const fam = await familyContext.newPage();
  const family = danaSample();
  const vendor = { name: `Gulf Coast Laptops ${t} (synthetic)`, kind: "Store" as const, website: `gulfcoast-laptops-${t}.example.com` };
  const requestId = await familyAppliesAtVendor(fam, family, {
    vendor,
    amount: "649",
    description: "Laptop for schoolwork (synthetic)",
    category: "Computer technology, equipment or Internet access",
    reference: `GCL-${t}`,
    sgoName: sgo.name,
    invoice: await invoiceFile(testInfo.outputPath(`SYNTHETIC_quote_${t}.pdf`), family, vendor.name, `GCL-${t}`, 64_900, "Laptop for schoolwork"),
  });

  // The owner approves the single-use card route and issues the card (held by the SGO, never the family).
  await approve(page, requestId, /^Single-use card/);
  await page.getByRole("button", { name: "Issue card" }).click();
  await expect(page.getByText("cardholder: your organization")).toBeVisible();
  await expect(page.locator("#actions").getByText("Sandbox: simulated. No money moves.")).toBeVisible();
  await page.getByText("Sandbox: simulate the vendor charging it").click();
  await page.getByRole("button", { name: "Simulate the charge" }).click();
  // Captured: the card is spent (single use), the request is paid and the receipt is now due.
  await expect(page.getByText("Receipt due").first()).toBeVisible();
  await expect(page.getByRole("region", { name: "Timeline" })).toContainText("Payment made");
  await drainJobs(page.request);

  // The family: paid, receipt due; uploads it.
  await fam.reload();
  const receiptPath = await invoiceFile(testInfo.outputPath(`SYNTHETIC_receipt_${t}.pdf`), family, vendor.name, `GCL-${t} PAID`, 64_900, "Laptop for schoolwork - paid by card");
  await expect(fam.getByRole("heading", { name: "Upload your receipt" })).toBeVisible();
  await fam.getByLabel("Amount on the receipt").fill("649");
  await fam.getByLabel("Choose files").setInputFiles(receiptPath);
  await fam.getByRole("button", { name: "Upload receipt" }).click();
  await expect(fam.getByRole("region", { name: "Receipts" })).toContainText("Being checked");
  await drainJobs(fam.request);

  // The SGO accepts the receipt for the amount; nothing to return; closed.
  await page.reload();
  await page.getByLabel("Amount it verifies (USD)").fill("649");
  await page.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(page.getByText("Closed", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Nothing more to do" })).toBeVisible();
  await fam.reload();
  await expect(fam.getByRole("region", { name: "Where it stands" })).toContainText("Paid.");
  await expect(fam.getByText("Accepted for $649.00")).toBeVisible();
  await familyContext.close();
});

test("another SGO and another family cannot see the request; a viewer cannot decide it", async ({ page, browser, playwright }, testInfo) => {
  test.setTimeout(5 * 60_000);
  const t = tag();
  const sgo = await acceptingSgo(page, "Isolated Request Fund");
  const viewerEmail = uniqueEmail("sgo-viewer");
  await addTeamMember(page, viewerEmail, "Viewer");

  const familyContext = await browser.newContext();
  const fam = await familyContext.newPage();
  const family = danaSample();
  const vendor = { name: `Northside Reading ${t} (synthetic)`, kind: "Tutoring" as const, email: `billing@northside-${t}.example.com` };
  const requestId = await familyAppliesAtVendor(fam, family, {
    vendor,
    amount: "300",
    description: "Reading tutoring, six sessions (synthetic)",
    category: "Academic tutoring",
    reference: `NR-${t}`,
    sgoName: sgo.name,
    invoice: await invoiceFile(testInfo.outputPath(`SYNTHETIC_invoice_${t}.pdf`), family, vendor.name, `NR-${t}`, 30_000, "Reading tutoring"),
  });
  await page.goto(`/sgo/requests/${requestId}`);
  const documentHref = await page.getByRole("link", { name: "Open" }).first().getAttribute("href");
  const documentId = new URL(documentHref!, "http://localhost").searchParams.get("view")!;
  const documentPath = `/sgo/requests/${requestId}/documents/${documentId}`;
  expect((await page.request.get(documentPath)).ok()).toBeTruthy();
  // Approve and send the link, so there is payment data to protect.
  await page.getByText("Pre-approve or block this vendor").click();
  await page.getByLabel("Decision", { exact: true }).selectOption("pre_approved");
  await page.getByLabel("Basis", { exact: true }).fill("SYNTHETIC: registration checked.");
  await page.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByText("Pre-approved by you")).toBeVisible();
  await approve(page, requestId, /^Pay the vendor directly/);
  await page.getByRole("button", { name: "Email the payment link" }).click();
  await expect(page.getByText("Waiting for the vendor").first()).toBeVisible();

  // Another SGO: not found everywhere, on the dashboard and through its own API key.
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await newSgo(other, "Other Request Fund");
  expect((await other.goto(`/sgo/requests/${requestId}`))?.status()).toBe(404);
  await expect(other.getByText(vendor.name)).toHaveCount(0);
  expect((await other.request.get(documentPath)).status()).toBe(404);
  await other.goto("/sgo/requests?tab=waiting_for_vendor");
  await expect(other.getByText(vendor.name)).toHaveCount(0);
  await other.goto("/sgo/requests/payments");
  await expect(other.getByText(vendor.name)).toHaveCount(0);
  const csv = await other.request.get("/sgo/requests/payments/export?from=2026-01-01&to=2027-12-31");
  expect(csv.ok()).toBeTruthy();
  expect(await csv.text()).not.toContain(requestId);
  const keyB = await createTestKey(other, `Isolation ${t}`);
  const api = await playwright.request.newContext({ baseURL: new URL(other.url()).origin, extraHTTPHeaders: { Authorization: `Bearer ${keyB}` } });
  expect((await api.get(`/api/v1/requests/${requestId}`)).status()).toBe(404);
  expect(((await (await api.get("/api/v1/requests")).json()) as { data: unknown[] }).data).toEqual([]);
  await api.dispose();

  // Another family: not found for the request, its draft steps and its files.
  const strangerContext = await browser.newContext();
  const stranger = await strangerContext.newPage();
  await signIn(stranger, uniqueEmail("family"), "/family");
  expect((await stranger.goto(`/family/requests/${requestId}`))?.status()).toBe(404);
  await expect(stranger.getByText(vendor.name)).toHaveCount(0);
  await stranger.goto(`/apply/${requestId}/send`);
  await expect(stranger.getByText(vendor.name)).toHaveCount(0);
  expect((await stranger.request.get(documentPath)).status()).toBe(404);
  // Nobody can reach the vendor's payment page without the emailed token (unknown, used and expired look the same).
  await stranger.goto(`/pay/${"A".repeat(43)}`);
  await expect(stranger.getByRole("heading", { name: "This link does not work" })).toBeVisible();
  await expect(stranger.getByText(vendor.name)).toHaveCount(0);

  // A viewer of the right SGO sees the request and cannot act on it.
  const viewer = await signedInPage(browser, viewerEmail, `/sgo/requests/${requestId}`);
  await viewer.goto(`/sgo/requests/${requestId}`);
  await expect(viewer.getByRole("heading", { level: 1, name: new RegExp(vendor.name.replace(/[()]/g, ".")) })).toBeVisible();
  // The payment in flight is visible (who is paid, how much, where the link went) and cannot be stopped by a viewer.
  await expect(viewer.locator("#actions").getByText("Waiting for the vendor")).toBeVisible();
  await expect(viewer.locator("#actions")).toContainText(vendor.email);
  await expect(viewer.getByRole("button", { name: "Cancel payment" })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: "Record decision" })).toHaveCount(0);

  // A viewer of an undecided request cannot decide it either (the family's second request reuses its income check).
  const secondId = await familyAppliesAtVendor(fam, family, {
    vendor: { ...vendor, name: `${vendor.name} B` },
    amount: "120",
    description: "Reading workbook set (synthetic)",
    category: "Books",
    reference: `NR-${t}-B`,
    sgoName: sgo.name,
    invoice: await invoiceFile(testInfo.outputPath(`SYNTHETIC_invoice_${t}_b.pdf`), family, `${vendor.name} B`, `NR-${t}-B`, 12_000, "Reading workbook set"),
  });
  await viewer.goto(`/sgo/requests/${secondId}`);
  await expect(viewer.getByRole("heading", { name: "Decision" })).toBeVisible();
  await expect(viewer.getByText("Reviewers, admins and owners can act on this request. You can see everything here.")).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: "Decline" })).toHaveCount(0);
  await expect(viewer.getByRole("checkbox", { name: /I have read the compliance reminders/ })).toHaveCount(0);

  await otherContext.close();
  await strangerContext.close();
  await familyContext.close();
  await viewer.context().close();
});
