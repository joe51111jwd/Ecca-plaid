/**
 * Shared steps for the end-to-end suite. Every person, organization, address and document used here is SYNTHETIC
 * (reserved .test addresses, fixtures from tests/fixtures/synthetic, EINs with the 00- prefix the IRS does not
 * assign).
 *
 * The suite runs against a dev server on a throwaway embedded database (playwright.config.ts). Nothing is seeded:
 * each test creates what it needs through the product's own screens and API, with unique names and addresses, so
 * tests do not depend on each other or on their order.
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";

export const FIXTURES = join(process.cwd(), "tests", "fixtures", "synthetic");
export const fixture = (file: string): string => join(FIXTURES, file);

/** SYNTHETIC documents (see tests/fixtures/synthetic/manifest.json). All name the synthetic "Dana Sample". */
export const SNAP_LETTER = fixture("SYNTHETIC_tf0001_snap_approved.pdf");
export const SNAP_PHOTO = fixture("SYNTHETIC_tf0001_snap_photo.png");
export const W2_PDF = fixture("SYNTHETIC_w2_2025_copyB.pdf");

/** The platform admin granted on first sign-in by PLATFORM_ADMIN_EMAILS in playwright.config.ts. */
export const ADMIN_EMAIL = "admin@passport.test";

/** A short random tag so names and addresses never collide across tests or runs against a reused server. */
export function tag(): string {
  return randomBytes(4).toString("hex");
}

export function uniqueEmail(role: string): string {
  return `${role}.${tag()}@passport.test`;
}

interface OutboxEmail {
  id: string;
  to: string;
  subject: string;
  template: string | null;
  text: string;
  links: string[];
  createdAt: string;
}

/** The newest email recorded for `to` (optionally of one template), polled until it appears. */
export async function latestEmail(request: APIRequestContext, to: string, template?: string, after?: Date): Promise<OutboxEmail> {
  let found: OutboxEmail | null = null;
  await expect
    .poll(
      async () => {
        const q = new URLSearchParams({ to, ...(template ? { template } : {}) });
        const res = await request.get(`/dev/mail/latest?${q.toString()}`);
        if (!res.ok()) return null;
        const mail = (await res.json()) as OutboxEmail;
        if (after && Date.parse(mail.createdAt) < after.getTime()) return null;
        found = mail;
        return mail.id;
      },
      { message: `an email to ${to}${template ? ` (${template})` : ""}`, timeout: 15_000 },
    )
    .not.toBeNull();
  return found!;
}

/** The 6-digit sign-in code from the newest sign-in email to `to`. */
export async function signInCode(request: APIRequestContext, to: string, after: Date): Promise<string> {
  const mail = await latestEmail(request, to, "magic_link", after);
  const code = /\b(\d{6})\b/.exec(mail.text)?.[1];
  expect(code, "the sign-in email carries a 6-digit code").toBeTruthy();
  return code!;
}

/** Types a 6-digit code into the split code field (the field spreads a pasted code over its six boxes). */
async function enterCode(page: Page, code: string): Promise<void> {
  await page.getByLabel("Digit 1 of 6").fill(code);
  const button = page.getByRole("button", { name: "Sign in", exact: true });
  // The form submits by itself once six digits are in; press the button only if it is still there.
  await button.click({ timeout: 3_000 }).catch(() => undefined);
}

/**
 * Fills the email field and asks for a code, until the "Check your email" confirmation shows. A dev server compiling
 * a route for the first time can reload the page under the test, so the step is retried while the form is still
 * there (never once the confirmation is up, so no second email is requested).
 */
async function requestCode(page: Page, fieldLabel: string, buttonName: string, email: string): Promise<void> {
  const confirmation = page.getByText("Check your email");
  await expect(async () => {
    if (await confirmation.isVisible()) return;
    await page.waitForLoadState("networkidle");
    await page.getByLabel(fieldLabel).fill(email);
    await page.getByRole("button", { name: buttonName }).click();
    await expect(confirmation).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
}

/** Signs in on /sign-in with an emailed code. Returns once the browser has left the sign-in page. */
export async function signIn(page: Page, email: string, next?: string): Promise<void> {
  const since = new Date(Date.now() - 1_000);
  await page.goto(next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in");
  await requestCode(page, "Email address", "Email me a sign-in link", email);
  await enterCode(page, await signInCode(page.request, email, since));
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

/** Runs the job queue until nothing is due (the dev server also runs jobs inline; this just does not wait for it). */
export async function drainJobs(request: APIRequestContext): Promise<void> {
  const res = await request.post("/api/internal/jobs/run?drain=1");
  expect(res.ok(), `job runner: ${res.status()}`).toBeTruthy();
}

/** Creates an SGO workspace for a freshly signed-in person via /sgo/signup. */
export async function createSgoWorkspace(page: Page, opts: { name: string; ein?: string; city?: string }): Promise<void> {
  await page.goto("/sgo/signup");
  await page.getByLabel("Organization name").fill(opts.name);
  if (opts.ein) await page.getByLabel("EIN(optional)").fill(opts.ein);
  if (opts.city) await page.getByLabel("City(optional)").fill(opts.city);
  await page.getByRole("combobox", { name: "State" }).selectOption("TX");
  await page.getByRole("checkbox", { name: /I understand the workspace starts in test mode/ }).check();
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/sgo") && !url.pathname.startsWith("/sgo/signup"));
}

/** A new SGO, owned by a new person who is left signed in on `page`. */
export async function newSgo(page: Page, label = "E2E Scholarship Fund"): Promise<{ ownerEmail: string; name: string }> {
  const ownerEmail = uniqueEmail("sgo-owner");
  const name = `${label} ${tag()} (synthetic)`;
  await signIn(page, ownerEmail);
  await createSgoWorkspace(page, { name });
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  return { ownerEmail, name };
}

/** Creates a verification on /sgo/verifications/new and returns the family link and the verification id. */
export async function createVerificationInDashboard(page: Page, opts: { applicantName: string; email: string; ref: string }): Promise<{ familyUrl: string; verificationId: string }> {
  await page.goto("/sgo/verifications/new");
  await page.getByLabel("Applicant name(optional)").fill(opts.applicantName);
  await page.getByLabel("Family's email(optional)").fill(opts.email);
  await page.getByLabel("Your reference(optional)").fill(opts.ref);
  await page.getByRole("button", { name: "Create verification" }).click();
  const created = page.getByRole("status").filter({ hasText: "Verification created" });
  await expect(created).toBeVisible();
  const familyUrl = (await created.locator("code").first().textContent())?.trim() ?? "";
  expect(familyUrl).toMatch(/\/v\/[A-Za-z0-9_-]{20,}$/);
  const href = await created.getByRole("link", { name: "Open the verification" }).getAttribute("href");
  const verificationId = href?.split("/").pop() ?? "";
  expect(verificationId).toMatch(/^ver_/);
  return { familyUrl, verificationId };
}

export interface SyntheticFamily {
  email: string;
  firstName: string;
  lastName: string;
  studentFirstName: string;
  address: { line1: string; city: string; zip: string };
}

/** The synthetic household the fixture documents name (Dana Sample, Harris County). */
export function danaSample(email = uniqueEmail("family")): SyntheticFamily {
  return { email, firstName: "Dana", lastName: "Sample", studentFirstName: "Riley", address: { line1: "100 Fixture Lane", city: "Houston", zip: "77002" } };
}

/** On a family link's start page: email → code → signed in (lands on the permission screen). */
export async function familySignIn(page: Page, familyUrl: string, email: string): Promise<void> {
  const since = new Date(Date.now() - 1_000);
  await page.goto(familyUrl);
  await requestCode(page, "Your email address", "Email me a code", email);
  await enterCode(page, await signInCode(page.request, email, since));
  await page.waitForURL(/\/consent$/);
}

/** Permission, address, people and custody: everything before proof of income. Ends on the upload screen. */
export async function familyDescribesHousehold(page: Page, family: SyntheticFamily): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Your permission" })).toBeVisible();
  await page.getByRole("checkbox", { name: /I am the adult in charge of this household/ }).check();
  await page.getByRole("button", { name: "Give permission and continue" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Where do you live?" })).toBeVisible();
  await page.getByLabel("Street address").fill(family.address.line1);
  await page.getByLabel("City").fill(family.address.city);
  await page.getByLabel("ZIP code").fill(family.address.zip);
  await page.getByRole("button", { name: "Save address" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "First, tell us about you" })).toBeVisible();
  await page.getByLabel("First name").fill(family.firstName);
  await page.getByLabel("Last name").fill(family.lastName);
  await page.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Who lives with your student?" })).toBeVisible();
  await page.getByRole("link", { name: "Add a person" }).click();
  await page.getByLabel("First name").fill(family.studentFirstName);
  await page.getByLabel("Last name").fill(family.lastName);
  await page.getByRole("radio", { name: /^Student applying for the scholarship/ }).check();
  await page.getByRole("button", { name: "Save person" }).click();
  await expect(page.getByRole("status").filter({ hasText: "2 people live in your home." })).toBeVisible();
  await page.getByRole("link", { name: "Everyone is listed" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "Where does your student live?" })).toBeVisible();
  await page.getByRole("radio", { name: "No, only in my home" }).check();
  await page.getByRole("button", { name: "Save and continue" }).click();

  await expect(page.getByRole("heading", { level: 1, name: "How do you want to show your income?" })).toBeVisible();
  await page.getByRole("radio", { name: /^Upload documents/ }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Upload your documents" })).toBeVisible();
}

export type UploadKind = "Benefits letter" | "W-2 form" | "Tax return" | "Pay stub";

/** Uploads one file under the chosen document type and waits until it is listed under "Your documents". */
export async function familyUploads(page: Page, kind: UploadKind, file: string): Promise<void> {
  await page.getByRole("radio", { name: new RegExp(`^${kind}`) }).check();
  await page.getByLabel("Choose files").setInputFiles(file);
  const name = file.split("/").pop()!;
  await expect(page.getByRole("region", { name: "Your documents" }).getByRole("button", { name: `Remove ${name}` })).toBeVisible();
}

/** On the upload screen: signs the statement that the household had no other income, and returns to the upload screen. */
export async function familySignsNoOtherIncome(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Sign a statement of no other income" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign a statement" })).toBeVisible();
  await page.getByRole("checkbox", { name: "I have read this statement. It is true and complete." }).check();
  await page.getByRole("button", { name: "Sign statement" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Upload your documents" })).toBeVisible();
}

/** Review and send; ends on the family's status screen. */
export async function familySubmits(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Review and send" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Review and send" })).toBeVisible();
  await page.getByRole("button", { name: "Send for checking" }).click();
  await page.waitForURL(/\/status$/);
}

/** The keying form for one uploaded file on the SGO's verification page (opened if collapsed). */
export async function keyingForm(page: Page, filename: string): Promise<Locator> {
  const form = page.getByRole("form", { name: `Key fields for ${filename}` });
  if (!(await form.isVisible())) await page.getByText("Key or correct the fields").first().click();
  await expect(form).toBeVisible();
  return form;
}

/** A reviewer confirms a SNAP approval letter's fields (unverified layouts always need a person), then re-runs. */
export async function reviewerConfirmsSnapLetter(page: Page, filename: string, letter: { date: string; recipient: string; member?: string }): Promise<void> {
  const form = await keyingForm(page, filename);
  await form.getByLabel("What this document is").selectOption({ label: "Benefits award letter" });
  // The reviewer says whose letter it is: the person must be on the household roster (proposed rules).
  await form.getByLabel("Whose document(optional)").selectOption({ label: letter.member ?? "Dana Sample" });
  await form.getByLabel("Program").selectOption({ label: "SNAP" });
  await form.getByLabel("Letter date(optional)").fill(letter.date);
  await form.getByLabel("What the letter shows").selectOption({ label: "Approved" });
  await form.getByLabel("Recipient as printed(optional)").fill(letter.recipient);
  await form.getByLabel("Issuing agency(optional)").fill("Texas Health and Human Services Commission");
  await form.getByLabel("Why you keyed or corrected these fields(optional)").fill("Checked the synthetic notice: SNAP approved, dated within 12 months.");
  await form.getByRole("button", { name: "Save keyed fields" }).click();
  await expect(page.getByText(/Saved \d+ keyed fields?\. Re-run the check to use them\./)).toBeVisible();
  await rerunCheck(page);
}

/** Presses "Re-run the check" and waits for the page to show a decided status. */
export async function rerunCheck(page: Page): Promise<void> {
  await page.getByRole("region", { name: "Re-run the check" }).getByRole("button", { name: "Re-run the check" }).click();
  await drainJobs(page.request);
  await page.reload();
}

/** The decision block's status text on the SGO verification page. */
export function decisionSection(page: Page): Locator {
  return page.locator("main");
}

/** Evidence is generated by a job after the decision: drains the queue and reloads until the pack links appear. */
export async function waitForEvidenceLinks(page: Page): Promise<{ pdf: string; json: string }> {
  const json = page.getByRole("link", { name: "Signed JSON" });
  await expect(async () => {
    await drainJobs(page.request);
    await page.reload();
    await expect(json).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  const pdf = await page.getByRole("link", { name: "PDF", exact: true }).getAttribute("href");
  return { pdf: pdf!, json: (await json.getAttribute("href"))! };
}

/** Creates a test-mode key on /sgo/developers and returns the secret shown once. */
export async function createTestKey(page: Page, name: string): Promise<string> {
  await page.goto("/sgo/developers");
  await page.getByLabel("Key name").fill(name);
  await page.getByRole("button", { name: "Create test key" }).click();
  await page.getByRole("button", { name: "Show Secret key" }).click();
  const key = (await page.locator('code[aria-label="Secret key"]').textContent())?.trim() ?? "";
  expect(key).toMatch(/^ecca_test_/);
  return key;
}

/* ------------------------------------------------------------------------------------------ purchase requests */

/** Turns on "Accept purchase requests from families" on /sgo/settings (an owner or admin, signed in on `page`). */
export async function sgoAcceptsRequests(page: Page): Promise<void> {
  await page.goto("/sgo/settings");
  const card = page.locator("form").filter({ has: page.getByRole("button", { name: "Save request settings" }) });
  await card.getByRole("switch", { name: /Accept purchase requests from families/ }).check();
  await card.getByLabel("Note families see(optional)").fill("SYNTHETIC: e2e fund, takes tutoring and school costs.");
  await card.getByRole("button", { name: "Save request settings" }).click();
  await expect(card.getByRole("status")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: /Accept purchase requests from families/ })).toBeChecked();
}

export interface VendorPlan {
  name: string;
  /** The "Kind of provider" option, as shown. */
  kind: "School" | "Tutoring" | "Special needs services" | "Store" | "Program or camp" | "Something else";
  website?: string;
  email?: string;
}

export interface RequestPlan {
  vendor: VendorPlan;
  /** Dollars, as typed. */
  amount: string;
  description: string;
  /** The "Kind of expense" option, as shown. */
  category: string;
  reference: string;
  sgoName: string;
  /** A SYNTHETIC invoice file on disk. */
  invoice: string;
}

/** The deep link a school or tutor's page could carry: /apply prefilled with the provider's details. */
export function applyDeepLink(plan: RequestPlan): string {
  const q = new URLSearchParams({ vendor: plan.vendor.name, amount: plan.amount, ref: plan.reference });
  if (plan.vendor.website) q.set("url", plan.vendor.website);
  return `/apply?${q.toString()}`;
}

/**
 * The family's income check that a request opened, through the normal intake (/family/verifications/{id}/…), with the
 * SYNTHETIC W-2 and the no-other-income statement. Ends decided (eligible) after the job queue drains.
 */
export async function familyFinishesIncomeCheck(page: Page, family: SyntheticFamily): Promise<void> {
  await expect(page.getByRole("heading", { level: 1, name: "Your permission" })).toBeVisible();
  await page.getByRole("checkbox", { name: /I am the adult in charge of this household/ }).check();
  await page.getByRole("button", { name: "Give permission and continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "First, tell us about you" })).toBeVisible();
  await page.getByLabel("First name").fill(family.firstName);
  await page.getByLabel("Last name").fill(family.lastName);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Who lives with your student?" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "2 people live in your home." })).toBeVisible();
  await page.getByRole("link", { name: "Everyone is listed" }).click();
  await page.getByRole("radio", { name: "No, only in my home" }).check();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "How do you want to show your income?" })).toBeVisible();
  await page.getByRole("radio", { name: /^Upload documents/ }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Upload your documents" })).toBeVisible();
  await familyUploads(page, "W-2 form", W2_PDF);
  await familySignsNoOtherIncome(page);
  await familySubmits(page);
  await drainJobs(page.request);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "You meet the income requirement" })).toBeVisible();
}

/**
 * A family that has never used Passport applies at a provider that has never heard of it: opens the deep link, signs
 * in, adds the student, names the provider, describes the expense, adds the home address, picks the organization,
 * uploads the SYNTHETIC invoice, verifies its income (or reuses a result it already has with that organization) and
 * sends the request. Returns the request id; ends on the family's request page.
 */
export async function familyAppliesAtVendor(page: Page, family: SyntheticFamily, plan: RequestPlan): Promise<string> {
  await page.goto(applyDeepLink(plan));
  await expect(page.getByRole("heading", { level: 1, name: "Apply for scholarship funding at any school, tutor or program" })).toBeVisible();
  const prefill = page.getByRole("region", { name: "From the link you opened" });
  await expect(prefill.getByText(plan.vendor.name)).toBeVisible();
  const start = page.getByRole("link", { name: /^Start/ });
  const next = new URL((await start.getAttribute("href"))!, "http://localhost").searchParams.get("next");
  if (next) await signIn(page, family.email, next);
  else await start.click();

  // Step 1: the student (added on the spot by a new family), then the provider, prefilled from the link.
  await expect(page.getByRole("heading", { level: 1, name: "Who is this for, and where?" })).toBeVisible();
  const studentName = `${family.studentFirstName} ${family.lastName}`;
  if (!(await page.getByRole("radio", { name: studentName }).isVisible())) {
    await page.getByLabel("First name").fill(family.studentFirstName);
    await page.getByLabel("Last name").fill(family.lastName);
    await page.getByRole("button", { name: "Add student" }).click();
  }
  await page.getByRole("radio", { name: studentName }).check();
  await page.getByRole("radio", { name: /^Add it/ }).check();
  await expect(page.getByRole("textbox", { name: "Name", exact: true })).toHaveValue(plan.vendor.name);
  await page.getByLabel("Kind of provider").selectOption({ label: plan.vendor.kind });
  if (plan.vendor.email) await page.getByLabel("Billing or contact email(optional)").fill(plan.vendor.email);
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 2: the expense (the amount and reference came with the link).
  await expect(page.getByRole("heading", { level: 1, name: "What is it for?" })).toBeVisible();
  await expect(page.getByLabel("Amount")).toHaveValue(plan.amount);
  await expect(page.getByLabel("Invoice or quote number(optional)")).toHaveValue(plan.reference);
  await page.getByLabel("What it is").fill(plan.description);
  await page.getByRole("radio", { name: plan.category, exact: true }).check();
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 3: the home address (organizations take requests by State), then the organization.
  const addressFirst = page.getByRole("heading", { level: 1, name: "Add your home address first" });
  const choose = page.getByRole("heading", { level: 1, name: "Choose the organization" });
  await expect(addressFirst.or(choose)).toBeVisible();
  if (await addressFirst.isVisible()) {
    await page.getByLabel("Street address").fill(family.address.line1);
    await page.getByLabel("City").fill(family.address.city);
    await page.getByLabel("ZIP code").fill(family.address.zip);
    await page.getByRole("button", { name: "Save address" }).click();
  }
  await expect(choose).toBeVisible();
  await page.getByRole("radio", { name: new RegExp(`^${escapeRegExp(plan.sgoName)}`) }).check();
  await page.getByRole("button", { name: "Save and continue" }).click();

  // Step 4: the invoice.
  await expect(page.getByRole("heading", { level: 1, name: "Add the invoice or quote" })).toBeVisible();
  const requestId = /\/apply\/(req_[A-Za-z0-9_-]+)\//.exec(page.url())?.[1] ?? "";
  expect(requestId).toMatch(/^req_/);
  await page.getByRole("radio", { name: "Invoice", exact: true }).check();
  await page.getByLabel("Choose files").setInputFiles(plan.invoice);
  const filename = plan.invoice.split("/").pop()!;
  await expect(page.getByRole("region", { name: "Your files" }).getByRole("button", { name: `Remove ${filename}` })).toBeVisible();
  await page.getByRole("link", { name: "Continue" }).click();

  // Step 5: income, once.
  await expect(page.getByRole("heading", { level: 1, name: "Check your income once" })).toBeVisible();
  const startCheck = page.getByRole("button", { name: "Start the income check" });
  const useExisting = page.getByRole("button", { name: "Use my income check" });
  await expect(startCheck.or(useExisting)).toBeVisible();
  if (await useExisting.isVisible()) {
    await expect(page.getByText(`You already checked your income with ${plan.sgoName}.`, { exact: false })).toBeVisible();
    await useExisting.click();
  }
  if (await startCheck.isVisible()) {
    await startCheck.click();
    const href = await page.getByRole("link", { name: "Continue the income check" }).getAttribute("href");
    await page.goto(href!);
    await familyFinishesIncomeCheck(page, family);
    await page.goto(`/apply/${requestId}/send`);
  } else {
    await expect(page.getByText(`Your income check with ${plan.sgoName} is done and can be used.`)).toBeVisible();
    await page.getByRole("link", { name: "Continue", exact: true }).click();
  }

  // Step 6: the statement, then send.
  await expect(page.getByRole("heading", { level: 1, name: "Check and send" })).toBeVisible();
  await expect(page.getByText("Sending a request does not promise a scholarship. You never pay a fee.")).toBeVisible();
  await page.getByRole("checkbox", { name: /I have read these statements and they are true/ }).check();
  await page.getByRole("button", { name: "Send the request" }).click();
  await page.waitForURL(new RegExp(`/family/requests/${requestId}`));
  await expect(page.getByRole("status").filter({ hasText: `Sent to ${plan.sgoName}.` })).toBeVisible();
  await drainJobs(page.request);
  return requestId;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The vendor's payment page, read from the newest payment-link email in the development outbox. */
export async function payLinkFromOutbox(request: APIRequestContext, to: string): Promise<string> {
  const mail = await latestEmail(request, to, "vendor_pay_link");
  const link = mail.links.find((l) => /\/pay\/[A-Za-z0-9_-]{32,}$/.test(l));
  expect(link, "the payment email carries the vendor's link").toBeTruthy();
  return new URL(link!).pathname;
}

/** An owner or admin adds a person to the organization on /sgo/settings/team. */
export async function addTeamMember(page: Page, email: string, role: "Admin" | "Reviewer" | "Viewer"): Promise<void> {
  await page.goto("/sgo/settings/team");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Add", exact: true }) });
  await form.getByLabel("Email address").fill(email);
  await form.getByLabel("Role").selectOption({ label: role });
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("table", { name: "Team members" })).toContainText(email);
}
