# Passport walkthrough — script

The video (`passport-walkthrough.mp4`, 15:38) read as text: every title card and every caption, with the time it appears. Recorded 2026-11-30 against the seeded sandbox. Everything shown is synthetic.

## 0:00 — Chapter 0: What this is

**[0:00] Title card**

> Passport · walkthrough: Income verification and tax-credit giving for the federal scholarship tax credit
> Texas first, built to the October 2026 proposed rules (not final).
> One app, three pieces, one shared verification engine.

**[0:17] Title card**

> The three pieces: Who uses what
> Donor checkout — donors give to a listed scholarship organization (SGO).
> Family intake — a parent verifies household income once.
> Verification core — the SGO's dashboard and API: decisions, review, evidence.

**[0:35] Title card**

> What you are about to see: Nine short chapters
> The website, then a family verifying on a phone.
> The SGO dashboard — the longest part: it is what an SGO buys.
> A donor's gift, the camp handoff, and a family applying at any vendor.
> Your admin console, and what is real.

## 0:55 — Chapter 1: The website

**[0:55] Title card**

> Chapter 1: The website
> The public home page at /: what Passport is, the key dates, and the ground rules it is built on.

- **[1:03]** The home page: one line on what Passport does, and the dates that drive everything — the credit starts January 1, 2027.
- **[1:13]** Key facts from the statute and proposed rules: the $1,700 cap per taxpayer and the 300%-of-area-median income limit.
- **[1:24]** How it works: a sample sheet of paperwork is scanned and melts into a single answer.
- **[1:43]** The result chip: eligible, labeled provisional — because the IRS has not published its own income limits yet.
- **[1:51]** The ground rules, stated up front: proposed rules, provisional limits, eligible is not an award, families never pay.
- **[2:02]** A door for each audience: donors, families, organizations, camps.

## 2:07 — Chapter 2: A family verifies (phone)

**[2:07] Title card**

> Chapter 2: A family verifies
> On a phone, from the SGO's link.
> Families never pay. Eligible is not a promise of an award.

- **[2:17]** The SGO sent this family a link. The page says who is asking, what will happen, and that checking income is not a promise of a scholarship.
- **[2:27]** No password: a single-use code is emailed. In this sandbox emails land in the development outbox at /dev/mail.
- **[2:37]** Permission first, in plain words: who gets what, why and for how long. The exact wording and its version are stored.
- **[2:47]** Checking the box is the parent's written instruction to share (the consumer-directed design the FCRA calls for).
- **[2:56]** The address decides the Texas county, and the county decides the income limit.
- **[3:02]** Resolved to Harris County. A ZIP that spans counties is never guessed: the family picks.
- **[3:08]** Household size follows the proposed household definition: the student and everyone living with them.
- **[3:15]** Shared custody is never guessed: if the student lives in two homes, the answers go to a reviewer.
- **[3:22]** Upload, or connect a payroll or bank account (simulated here).
- **[3:27]** A 2025 W-2, synthetic. It is a PDF with a text layer, so it is read right away; nobody has to type it in.
- **[3:37]** A W-2 shows wages only, so the parent also signs that the household had no other income.
- **[3:44]** Sent. The engine checks the W-2 and the statement against the limit for the family's county.
- **[3:51]** Decided on the spot, with no person needed: the household's 2025 income is under the income limit for its county.
- **[4:00]** The limit is provisional, and being eligible is not a promise of a scholarship. Families never pay.

## 4:07 — Chapter 3: The SGO dashboard

**[4:07] Title card**

> Chapter 3: The SGO dashboard
> What a scholarship organization buys: the queue, the decisions, human review, evidence packs, giving records and the API.
> Signed in as the owner of “Demo: Lone Star Scholarship Fund (sandbox)”, a fictional sandbox SGO.

- **[4:26]** Home: what needs attention — cases waiting for a reviewer, donors who need donor numbers, setup steps left. Limits are provisional; eligible is not an award.
- **[4:37]** Every family the SGO asked to verify, with status and the SGO's own reference.
- **[4:45]** The family from chapter 2. Their W-2 was read and the engine decided: eligible by the direct method, decided automatically.
- **[4:54]** The limit used is labeled PROVISIONAL (HUD-derived). Its source, table version and effective date are recorded with the decision.
- **[5:03]** Every decided case has an evidence pack: a PDF for people and a signed JSON record for machines. Downloads are audited.
- **[5:12]** The evidence pack PDF: decision, method, household, area, the limit, its source and both readings.
- **[5:21]** Extracted fields, file hashes instead of raw files, and the consent record with its version and timestamp.
- **[5:30]** The same facts as a signed JSON record (Ed25519). Anyone can check it against /.well-known/jwks.json with npm run evidence:verify.
- **[5:39]** The review queue: what the engine could not decide, oldest first, each with a short reason.
- **[5:46]** Starr County. The proposed rule can be read two ways, and here the readings differ: $92,880 versus $201,000 for two people.
- **[5:58]** This household's income falls between them. The engine decides only where both readings agree, so a person decides this one.
- **[6:07]** Another case from the queue: a phone photo of a W-2. Photos have no text layer, so nothing is guessed from it.
- **[6:15]** The reviewer opens the file. Opening it is written to the audit log.
- **[6:21]** The reviewer keys the figure from the photo: 2025 W-2 wages, box 1.
- **[6:28]** The engine decides again with the keyed figure: eligible, direct method. The evidence pack records that a reviewer keyed it.
- **[6:36]** Donations: each gift's designated amount, kept separate from any fee.
- **[6:42]** Acknowledgments: one per donor per year, with a unique donor number from the IRS SGO portal — never invented.
- **[6:50]** The IRS report, due February 28.
- **[6:54]** Developers: test API keys (stored only as hashes) and webhook endpoints with a log of every signed delivery.
- **[7:03]** The API docs: create a verification, read it, get a signed webhook when it is decided.

## 7:10 — Chapter 4: A donor gives

**[7:10] Title card**

> Chapter 4: A donor gives
> Individuals only, to an SGO on the list.
> Before January 1, 2027 gifts work in the sandbox and are plainly marked not credit-eligible.

- **[7:24]** Search is limited to listed SGOs. Until the IRS publishes its list, the list is our provisional one — and it says so.
- **[7:36]** The tax-math panel: $1,700 cap, joint returns, state-credit reduction, nonrefundable, five-year carryforward. A preview, never tax advice.
- **[7:48]** The banner: a sandbox gift, not credit-eligible yet. The credit starts January 1, 2027, and the list is provisional.
- **[7:58]** Name and address for the acknowledgment and the IRS report. No Social Security number or TIN is ever collected.
- **[8:07]** Individuals only; no earmarking for a named student; and the designation in exact words, made at the time of payment.
- **[8:18]** The designation is irrevocable; the exact words and their hash are stored. No self-serve refund.
- **[8:25]** The designated amount and any fee are always separate lines. With the fee structure at none, there is no fee at all.
- **[8:33]** Sandbox payment with a test card number: no money moves.
- **[8:38]** The immediate receipt — not the official acknowledgment, which the SGO sends by January 31 with the unique donor number.
- **[8:47]** The receipt email, as the development outbox recorded it.

## 8:51 — Chapter 5: The camp handoff

**[8:51] Title card**

> Chapter 5: The camp handoff
> A fictional summer camp's checkout with a “Pay with a scholarship” button.
> The camp pays the success fee on its own invoice. The family never pays; scholarship funds are never touched.

- **[9:06]** Camp Cedar Creek is a fictional booking site that installs the real embed script. Pick a session.
- **[9:12]** At checkout the family can pay with a scholarship. The camp's page receives events as the handoff moves.
- **[9:22]** The family's handoff page: the spot is held until a stated deadline. Free for families; no promise of a scholarship.
- **[9:31]** The camp's partner portal. Booking CCC-DEMO-0001 (seeded): that family submitted, so the spot is held while the SGO reviews.
- **[9:41]** On the SGO side, the reviewer confirms that family's SNAP letter.
- **[9:53]** Eligible. An award is a separate, explicit decision of the SGO — never automatic after verification.
- **[10:02]** Back in the camp's portal, CCC-DEMO-0001 now reads Awarded. The camp's success fee goes on its own invoice.

## 10:10 — Chapter 6: Apply at any vendor

**[10:10] Title card**

> Chapter 6: Apply at any vendor
> A family asks its scholarship organization to pay a school, tutor or program, even one that has never heard of Passport.
> The organization decides; nothing is promised. The payment rules are proposed, not final. In the sandbox no money moves.

- **[10:30]** A link from the tutor's page opens /apply with the provider's name, price and invoice number filled in. The tutor never signed up for anything.
- **[10:42]** This family verified its income with Lone Star earlier. It picks the student and names the provider: nobody has heard of Sunrise Math Lab.
- **[10:52]** The amount is the provider's own price for this student, with no markup. Kinds of expense follow the words of section 530(b)(3)(A).
- **[11:02]** Organizations that take requests from Texas families. The family already verified with this one.
- **[11:12]** The invoice, a synthetic PDF, attached from the phone.
- **[11:16]** Income is checked once. This family already has an eligible result with Lone Star, so nothing is uploaded again.
- **[11:26]** The family's statement in exact words: not related to the provider, no double payment, any excess goes back. Sending promises nothing.
- **[11:36]** Sent. Lone Star is reviewing it: not an approval yet, and the family never pays a fee.
- **[11:42]** Lone Star's request queue: the new request, a possible duplicate, and a camp the proposed rules do not settle.
- **[11:51]** The SGO sees everything: the student, the provider as the family typed it, the invoice, the income check and the duplicate check.
- **[12:02]** To pay a provider directly, the organization first records its own check of it, with the basis in its own words.
- **[12:10]** Approving is the organization's own decision: an amount no higher than the price, and one of the payment routes in the proposed rules.
- **[12:20]** Approved. The tutor gets a single-use payment link by email. No account and no integration on its side.
- **[12:27]** The tutor's page: who wants to pay it, how much, for which student and invoice. Nothing about the family's income.
- **[12:35]** It states in its own words: not related to the student, the amount is its real price, and any excess goes back to the organization.
- **[12:46]** Accepted. In the sandbox the payout is simulated: no money moves. The standard payout has no fee.
- **[12:53]** The payout is on its way. A sandbox payout settles after a simulated delay; here it is made to arrive now.
- **[13:01]** Paid and closed: the payment, its route and every fee (none here) stay in the record and the payments ledger.
- **[13:08]** The family's page now reads paid. It never handled the money, and never paid a fee.

## 13:14 — Chapter 7: Your admin console

**[13:14] Title card**

> Chapter 7: Your admin console
> Platform-admin only: the legal switches, the income-limit table, and the audit log.

- **[13:23]** Gates & fees. The fee structure stays at none: the rules do not say how a platform fee on a 25F gift is treated.
- **[13:31]** Choosing another structure is refused without counsel's memo reference and date — and every change is audited.
- **[13:39]** Live gifts stay off until you turn them on, after the credit date and the memo.
- **[13:45]** The income-limit table every decision uses: HUD FY 2026, provisional, 254 Texas counties. Swapping in the IRS table is one ingest job.
- **[13:58]** Look up any county: both readings for household sizes 1 to 8. Where they differ, incomes in between go to a person.
- **[14:07]** The audit log: every read of sensitive data and every change, newest first, never edited or deleted.

## 14:15 — Chapter 8: What is real, what is next

**[14:15] Title card**

> Chapter 8: What is real versus sandbox
> Real: the income engine for all 254 counties, decisions, review, evidence packs, purchase requests and their records, the API, webhooks, the dashboards.
> Sandbox stand-ins: payments, single-use cards and vendor payouts (no money moves), the payroll/bank rail, email (outbox), the SGO list (fictional).
> Every limit is labeled provisional until the IRS publishes its table. The payment rules are proposed, not final.

**[14:49] Title card**

> Only you can supply: Outside accounts and sign-offs
> A Stripe account (on the parent's entity), a data-rail contract (Plaid, Argyle, Pinwheel or Truv), and a card-issuing and payout partner that brings a bank.
> Counsel's memos: the fee structures, the FCRA posture, and which expenses qualify.
> IRS SGO portal registration (by each SGO), a domain, and an email sender.

**[15:15] Title card**

> Run it yourself: Three commands
> npm install  ·  npm run db:seed  ·  npm run dev
> Then open localhost:3000 — /sgo, /give, /demo/camp, /admin, /docs.
> Sign-in codes appear at /dev/mail. See README.md and docs/how-it-works.md.
