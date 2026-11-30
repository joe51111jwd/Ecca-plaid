# Architecture

One Next.js application that contains the three product pieces from the build spec and the shared core
they depend on.

| Piece | What it is | Where it lives |
| --- | --- | --- |
| 1. Donor checkout | Hosted giving page + embeddable widget with the section 25F tax-credit math, designation, payment, receipt, acknowledgment and IRS-report exports | `src/taxmath`, `src/server/donations`, `src/server/payments`, `src/app/give`, `src/app/embed/give` |
| 2. Family intake | Magic-link accounts, consent, household form, upload-or-auto-submit, point-of-booking handoff for camps/schools | `src/server/auth`, `src/server/households`, `src/server/rails`, `src/server/handoffs`, `src/app/v`, `src/app/family`, `src/app/embed/handoff`, `src/app/partner` |
| 3. Verification core | Texas income engine, decision service, evidence pack (PDF + signed JSON), HTTP API, webhooks, SGO dashboard | `src/engine/*`, `src/server/verifications`, `src/app/api/v1`, `src/app/sgo` |

Working product name: **Passport** (one constant in `src/lib/brand.ts`; do not hard-code it elsewhere).

## Layers and dependency rules

```
src/lib        pure utilities (clock, ids, money, crypto, csv, errors, env). No DB, no Next imports.
src/engine     PURE domain logic. No DB, no network, no Next, no process.env, no Date.now(): every function
               takes its inputs (including "today") as arguments and returns plain data.
               ami/ geo/ income/ decision/ documents/ evidence/
src/taxmath    PURE. The single module that owns every section 25F number and every sentence of tax copy.
src/db         Drizzle schema (src/db/schema/*.ts) and the database client.
src/server     Services: everything that touches the database, storage, email, payments or the network.
               One folder per domain, each with an index.ts that is its public API.
src/app        Next.js App Router: pages, server actions and route handlers. Thin: validate → call a
               service → render. No business rules here.
src/components shared UI (src/components/ui is the design-system kit; src/components/layout the shells).
src/features   feature-specific React components and client logic (e.g. src/features/payments,
               src/features/intake). Pages compose these; the shared kit stays generic.
src/i18n       English and Spanish dictionaries for family-facing screens.
```

Allowed imports: `app → server → engine/taxmath/db/lib`; `engine` and `taxmath` import only `lib`
(never `server`, `db` or `app`). A service may import another service only through that service's
`index.ts`.

## Runtime defaults (zero-config local development)

| Concern | Local default | Production |
| --- | --- | --- |
| Database | Embedded Postgres (PGlite) in `.data/pglite`, schema auto-synced | `DATABASE_URL` Postgres + `npm run db:migrate` |
| Jobs | Run inside the web process (`JOBS_INLINE`) | `npm run worker` or the cron-triggered `/api/internal/jobs/run` |
| Object storage | AES-256-GCM encrypted files in `.data/objects` | S3-compatible bucket, same envelope encryption |
| Email | Outbox table, viewable at `/dev/mail` | Resend |
| Payments | Sandbox processor (no money moves) | Stripe |
| Data rail | Simulated payroll/bank rail | A licensed rail adapter (Plaid first) |
| Document reading | Text-layer PDF parsers; scans/photos go to human review | Same, plus optional model-assisted extraction when `ANTHROPIC_API_KEY` is set |

All configuration is read through `env()` in `src/lib/env.ts`. All time is read through `now()` in
`src/lib/clock.ts` (so the January 1, 2027 gate, the 12-month award-letter window, link expiry, hold
windows and retention can be tested). All money is integer cents (`src/lib/money.ts`).

## Data model

The schema is the contract: read `src/db/schema/*.ts` (each table and column is documented there).

- `core.ts` users, organizations (type `sgo` | `business` | `platform`), memberships, platform_settings,
  audit_logs, jobs, emails, objects, rate_limits, api_keys, events, webhook_endpoints, webhook_deliveries
- `auth.ts` magic_links, sessions
- `sgo.ts` sgo_list_entries (provisional curated list now, IRS-published list later), sgo_profiles
- `verification.ts` households, household_members, consents, verifications, verification_events,
  documents, income_items, rail_connections, review_tasks, awards
- `donation.ts` donors, checkout_sessions, payments, donations, donor_numbers, acknowledgments,
  irs_reports, fee_ledger
- `business.ts` business_profiles, partnerships, handoffs, business_invoices, business_invoice_lines
- `request.ts` vendors, sgo_vendor_approvals, purchase_requests, request_documents, request_events,
  request_receipts, request_refunds, disbursements, vendor_pay_links, vendor_acceptances (see "Purchase requests at
  any vendor" below)

Conventions: ids are prefixed random strings from `newId()`; timestamps are `timestamptz`; status-like
columns are `text` typed with a TypeScript union (no Postgres enums); secrets are stored only as hashes
(`hashToken`); sensitive values use field encryption and a `_enc` suffix (`encryptField` /
`encryptJson`); every tenant-owned row carries `org_id` and every query for tenant data filters on it;
`mode` (`test` | `live`) separates sandbox data from real data everywhere.

Never stored: full Social Security numbers (parsers redact to the last four digits at most), card
numbers (a single-use card keeps its brand, last four digits and expiry only; the number is shown once to an owner or
admin and never written down), bank credentials, and the raw token of a vendor payment link (only its SHA-256).

## Access control

- **People** sign in with a single-use, short-lived email credential that works as a link or as a typed
  6-digit code (`magic_links`), which creates a `sessions` row and an HttpOnly cookie. One `users` row
  per email; what a user can do comes from `memberships` (SGO staff, business staff, platform admin)
  and from household ownership (parents).
- **Machines** use API keys (`Authorization: Bearer ecca_test_…` / `ecca_live_…`), stored hashed, scoped to
  one organization and one mode.
- Guards live in `src/server/auth` (`requireUser`, `requireOrgMember(orgId, roles)`,
  `requirePlatformAdmin`, `requireHouseholdAccess`) and `src/server/api` (`authenticateApiKey`). Every
  page, server action and route handler calls a guard first. Services take an explicit `orgId` /
  `householdId` scope argument and never trust ids from the client without checking ownership.
- Reads of sensitive data (documents, evidence, donor records) and all changes are written to
  `audit_logs` through `audit()` in `src/server/audit`.

## Verification lifecycle

```
SGO (API or dashboard) creates a verification  →  family link /v/{token}
family: sign in (magic link / code) → consent → household → choose path
        ├─ upload documents ─┐
        └─ auto-submit (rail)┴→ submit → jobs: extract → decide → evidence
decision: eligible | ineligible | needs_review   (pending while information is missing)
needs_review → SGO reviewer resolves (keys fields / approves / asks for more) → eligible | ineligible
decided → evidence pack PDF + signed JSON → event verification.decided → webhooks
later: result expires; a second SGO can reuse a still-valid result with a fresh consent (passport)
```

Public `status`: `pending`, `eligible`, `ineligible`, `needs_review`, `expired`, `canceled`.
`stage` gives the detail while pending (see `VerificationStage`).

Rules that must hold everywhere:

1. A failed or low-confidence document parse goes to `needs_review`. Never a silent yes.
2. `ineligible` means the evidence affirmatively shows income over the limit. Missing or unusable
   evidence is `pending`/`awaiting_family` or `needs_review`, not `ineligible`.
3. Every decision records the threshold used, its source (`hud_provisional` or `irs_published`), table
   version and effective date. While the table is HUD-derived every surface (API, dashboard, PDF, family
   screen) labels the result **provisional**.
   The proposed rule can be read two ways while the table is HUD-derived — 300% × area median × family-size
   multiplier, or 6 × HUD's Section 8 very-low-income limit — and the readings differ in 143 of 254 Texas
   counties (`docs/reference/sgo-verification-rules.md` F34). An automatic decision is made only where both
   readings agree: at or below the lower one is eligible, above the higher one is ineligible, in between is
   `needs_review`. Both figures are recorded and shown.
4. Verification does not promise an award. An award is a separate, explicit SGO decision (`awards`).
5. Shared custody is never guessed: unclear answers create a review task.

## Purchase requests at any vendor

A family asks a scholarship organization (SGO) to pay for a school, tutor or program, including one that has never
heard of Passport: nothing is needed on the vendor's side. Services: `src/server/requests` (the request and its
receipts), `src/server/vendors` (the vendor directory and each SGO's decisions about vendors),
`src/server/disbursements` (payments). Screens: `/apply` and `/family/requests` (family), `/sgo/requests`,
`/sgo/requests/payments` and `/sgo/vendors` (SGO), `/pay/{token}` (vendor), `/admin/vendors` (platform). API:
`GET /api/v1/requests` and `GET /api/v1/requests/{id}` (read-only; ids, amounts, status and route only).

The rules it rests on are in `docs/reference/money-movement/01-rules.md` (facts F1 to F18, quoting Prop. Reg.
1.25F-1(a)(13) and 1.25F-3(c)(5)) and `docs/reference/sgo-verification-rules.md` F71 to F77. They are **proposed
rules (REG-117199-25), not final** (F17). The product is designed to the proposed definition of a qualified digital
wallet (F1: families submit purchase requests, approved expenses are tracked, and the controls are pre-approved
vendors paid directly or timely receipts). Nothing in the product says Passport *is* a qualified digital wallet or
that using it satisfies a rule.

### Data model

- `vendors` — a provider as families named it (name, kind, website host parsed and never fetched, contact), mode-scoped.
  `status`: `new` (named by a family, nobody checked it), `verified` (a platform admin checked it, or the vendor
  accepted the refund terms in its own words on a payment link), `blocked` (platform-wide). Duplicates are merged by a
  platform admin (`merged_into_id`); a business account can claim a vendor.
- `sgo_vendor_approvals` — one SGO's own decision about a vendor: `pre_approved` (it verified the vendor as an
  appropriate provider), `blocked` (it will not pay it) or `none`, with the basis in the staff member's words, who and
  when. Another SGO never sees it.
- `purchase_requests` — household, student, SGO, vendor, mode, category, description, amount (the vendor's actual price
  for this student), service period, vendor reference, `already_paid`, `charged_by_student_school`, the linked income
  check (`verification_id`), the family's statement consent, the decision (approved amount, route, acknowledgements
  of duplicate and related-party signals, decline reason), the award it created, payment and receipt totals, the
  receipt window and any excess returned.
- `request_documents` — invoices, quotes and receipts (objects in storage, SHA-256, who uploaded); `payment_proof` for
  an SGO's own check image. `request_events` — the request's timeline. `request_receipts` (submitted, accepted for an
  amount, or rejected with a reason) and `request_refunds` (excess the vendor or family returned to the SGO).
- `disbursements` — one payment attempt: method (`recorded_check` | `recorded_ach` | `recorded_other` |
  `vendor_payout` | `wallet_card`), provider (`recorded` | `sandbox`), status (`pending`, `awaiting_vendor`, `issued`,
  `processing`, `settled`, `failed`, `canceled`, `returned`), amounts, fee terms frozen at creation, card brand/last
  four/expiry and merchant lock (never the number).
- `vendor_pay_links` (token hash, sent to, expiry, single use) and `vendor_acceptances` (the vendor's exact words, their
  version and SHA-256, who accepted, from where, the payout chosen).

### Request lifecycle

```
draft ──▶ submitted ──▶ in_review ⇄ more_info
  │           │             ├──▶ approved ──▶ paid ──▶ closed          (closed: completed)
  │           │             │       └──────────────────▶ closed        (approval withdrawn before payment)
  │           ├──▶ declined (the household is not income-eligible)
  │           │             └──▶ declined (the SGO, with a reason shown to the family)
  ├──▶ expired (stale draft)            more_info ──▶ expired (unanswered)
  └──▶ canceled ◀── submitted, in_review, more_info (the family before approval, or a deletion request)
```

`src/server/requests/state.ts` is the only place a status changes. Income is checked once: `attachVerification`
links an eligible, unexpired check the household already has with that SGO; otherwise it offers the passport reuse of
an eligible result with another SGO (new consent with exact words), or opens a new check for the request. A sent
request waits in `submitted` until its check is eligible (`request.verification_updated` moves it to `in_review`). An
approval is always the SGO's explicit decision and creates the award (`awards.offerAward`) in the same transaction;
the approved amount can never exceed the amount requested (no markup).

### Payment routes

Each route is named in code exactly as below, and `evaluateRoutes` shows the reviewer why a route is or is not offered.

| Route | Rests on | What the code enforces |
| --- | --- | --- |
| `family_reimbursement` | F6 | Only when the family already paid. Before the SGO records the payment: a receipt accepted for at least the amount (proving payment and qualification) and the staff member's duplicate-check statement (`DUPLICATE_CHECK_STATEMENT`, recorded with who, when, version and hash). The receipt window starts at approval. |
| `school_direct` | F7 | Mandatory for charges by the student's own school (the family's answer, or the SGO's determination), and only for them. Paid by the SGO's recorded payment or a vendor payment link; the school accepts in its own words that it returns any excess. |
| `vendor_direct` | F8 | Only after this SGO pre-approved the vendor (its own check, with the basis) or the vendor accepted the refund terms in a payment link from this SGO. The vendor states it is not related to the student, the amount is its actual price, and it returns any excess. Related-party signals must be acknowledged at approval. |
| `wallet_card` | F1, F9 | A single-use card whose cardholder is the SGO (never the family), limited to the approved amount and locked to the vendor's name and website host, valid `WALLET_CARD_VALID_DAYS`. A timely receipt is always required after the charge. Sandbox only: fails closed in live mode and production. |

Every route: duplicate signals (same student and vendor; same reference, overlapping period or same amount within
`DUPLICATE_AMOUNT_WINDOW_DAYS`; F71) must be acknowledged before approval, and the reimbursement guard re-checks them
before paying. Anything paid above the receipted cost shows as a refund due until the SGO records its return (F7, F8,
F10). The SGO always sees who is paid, by which route and every fee (F15, F16); a vendor may never learn the family's
income, and the vendor's page shows only the SGO's name, the amount, the student's name, the reference and the expiry.

Passport holds no money. A payment is either one the SGO made from its own bank and records (`recordExternalPayment`:
check, ACH or other; every mode; the real path today) or a simulated sandbox card or payout through the
`DisbursementProvider` interface. Card issuing and vendor payouts need a contracted partner that brings a bank; only
the interface and the sandbox exist, and they fail closed for live requests, in production, and when
`DISBURSEMENTS_PROVIDER=disabled`. In the sandbox, `simulateCapture` and `simulateDecline` stand in for the vendor
charging a card, and `simulatePayoutSettle` / `simulatePayoutReturn` make a payout on its way arrive now or come back.

### Categories

Expense categories come only from the words of section 530(b)(3)(A) (sgo-verification-rules.md F75), each tied to its
clause (`src/server/requests/categories.ts`). Anything else is `other: the organization decides`. Which expenses
qualify is not settled (F18) and camps and other out-of-school programs are not addressed, so `other` and any vendor of
kind `program` carry the "not settled in the proposed rules" caution (`EXPENSE_NOT_SETTLED`). An SGO may limit the
categories it takes.

### Policy constants (the sources are silent)

Each is a named constant marked POLICY in code, or a recorded attestation:

- What "timely" means for receipts: `DEFAULT_RECEIPT_WINDOW_DAYS` (30) unless the SGO sets its own window
  (`src/server/sgos/request-policy.ts`); reminders `RECEIPT_REMINDER_SCHEDULE` (7 days and 1 day before the end).
- How a vendor is "verified": the SGO's own pre-approval with its basis in its own words (`setVendorApproval`), or the
  vendor's acceptance of the refund terms on a payment link (exact words, version and SHA-256 recorded). A platform
  admin can also mark a vendor verified or blocked platform-wide.
- How the refund duty is imposed (F10): the vendor's statement on the payment link (`vendor_payment_terms` copy),
  and for the family the purchase-request statement; returns are recorded with `recordRefund`.
- `DRAFT_EXPIRY_DAYS` (60), `MORE_INFO_RESPONSE_DAYS` (30), `DUPLICATE_AMOUNT_WINDOW_DAYS` (120),
  `MAX_REQUEST_CENTS` ($100,000), `VENDOR_PAY_LINK_DAYS` (14), `WALLET_CARD_VALID_DAYS` (14),
  `SANDBOX_PAYOUT_SETTLE_MS` (standard 2 days, instant 1 minute), roles `REQUEST_DECIDER_ROLE` and `PAYMENT_ROLE`
  (reviewer), `CARD_REVEAL_ROLE` (admin), and the length limits in each module's `policy.ts`.

### Fees

Request fees are the platform setting `requests.fees`, gated like `fees.structure`: it defaults to `none` and changes
only with counsel's memo reference and date. Structures: `none`; `sgo_invoiced` (accrued to the fee ledger when a
payment settles, for the SGO to pay from administrative funds); `vendor_instant_payout` (only when the vendor itself
ticks the instant payout after seeing the dollar figure; the standard payout never has a fee). A fee is never charged
to the family and is always shown to the SGO. Invoicing SGOs for accrued request fees is not built yet.

## Engine contracts (pure functions)

- `src/engine/ami` — `getThreshold({ countyFips, householdSize, capPct?, table? })` returns
  `{ thresholdCents, medianIncomeCents, multiplier, capPct, area: { code, name, metro }, county: { fips, name },
  source, tableVersion, effectiveDate, provisional, method }`. The limit is
  `300% × area median × HUD family-size multiplier` (0.70, 0.80, 0.90, 1.00, 1.08, 1.16, 1.24, 1.32, then
  +0.08 per extra person) as described in the proposed rule. Data is a versioned JSON dataset in
  `data/ami/` produced by `npm run ami:ingest` from the official HUD file in `data/hud/`; when the IRS
  publishes its limitation table the same job ingests it and it becomes the source of truth.
- `src/engine/geo` — ZIP → candidate Texas counties (Census ZCTA relationship data in `data/geo/`),
  county lookup and name normalization, plus an online address geocoder adapter (used by a service, the
  pure part only parses).
- `src/engine/income` — income categories (what counts as household cash income), annualization helpers,
  `computeHouseholdIncome(items)`.
- `src/engine/decision` — `decide(input): Decision` for the direct and categorical methods, including
  review reasons, the provisional review band, SGO stricter caps, and result validity.
- `src/engine/documents` — `classifyDocument(text)`, `extractDocument(text, kind)` with per-field
  confidence, plus synthetic sample generators used by tests and demos.
- `src/engine/evidence` — `buildEvidenceRecord(...)`, `signEvidenceRecord(...)`, `verifyEvidenceRecord(...)`,
  `renderEvidencePdf(...)`.
- `src/taxmath` — `previewCredit(input)`, the constants (cap, start date, carryforward years), the fee
  structures, and every sentence of tax copy with a version id.

## Money rules (do not improvise)

- The designated section 25F amount and any platform fee are always separate lines. A fee is never
  described as part of the qualified contribution.
- Three fee structures exist in code (`none`, `sgo_invoiced`, `donor_service_fee`). The active one is a
  platform setting that defaults to `none` and can only be changed by a platform admin recording the
  counsel memo reference. No percentage of a live 25F gift is taken before that.
- Credit-eligible checkout is held behind the credit start date (January 1, 2027) AND the SGO being on the
  IRS SGO list at the moment of the gift (Texas has only an advance election; its list is due February 15,
  2027, and a gift to an organization that is not yet listed is not treated as credit-eligible). Before
  both are true, sandbox gifts work and are plainly marked as not credit-eligible.
- A donor may designate all or part of a payment as a qualified contribution. The designation is made at
  the time of payment, recorded with the exact words shown, and is irrevocable: there is no un-designate
  and no self-serve refund of a designated gift.
- With Stripe, a designated gift is a direct charge on the SGO's own connected account, so the money never
  sits in the platform's balance. Other settlement shapes need counsel sign-off first.
- The official acknowledgment is per donor, per SGO, per calendar year (SGO EIN, total designated, unique
  donor number, goods-or-services statement and value) and is due by January 31. The immediate email
  receipt is not the acknowledgment. Unique donor numbers come from the IRS SGO portal; we never invent
  real ones. Donor SSNs/TINs are not collected.
- Family-side fees do not exist. The business (camp, school, vendor) is invoiced for the success fee on
  its own account. The fee is never taken from the family and never netted from scholarship funds.
- Checkout is for individuals only.
- Purchase requests: no markup (the approved amount is at most the vendor's price for that student), Passport holds no
  money, request fees default to none and are never charged to the family (see "Purchase requests at any vendor").

## Copy rules (legal accuracy)

- Proposed-regulation content is never presented as settled law. Use "under the proposed rules".
- Never say or imply the IRS limitation table has been published until it has (`threshold_source`).
- Never call a gift "free" without the qualifiers: nonrefundable, only up to the donor's tax liability,
  up to the cap, and excluding any fee paid on top.
- The tax-math panel is a preview, not tax advice, and never invents the donor's tax liability.
- The SGO list is labeled provisional until the IRS list is the source.
- Consent text says who receives what, for what purpose and for how long; each grant stores the copy
  version, a hash of the exact words, and a timestamp.
- All tax and consent copy lives in versioned copy modules (`src/taxmath/copy.ts`,
  `src/server/consents/copy.ts`), not inline in components.
- Citations for these rules are in `docs/reference/`.

## Events and webhooks

Services call `emitEvent(orgId, type, payload, mode)`; the webhook dispatcher delivers each event to the
organization's subscribed endpoints with signed requests (Standard Webhooks headers), retries with
backoff, and records every attempt. Event types: `verification.started`, `verification.submitted`,
`verification.needs_review`, `verification.decided`, `verification.expired`, `verification.canceled`,
`donation.succeeded`, `donation.refunded`, `acknowledgment.issued`, `handoff.started`, `handoff.held`,
`handoff.eligible`, `handoff.awarded`, `handoff.declined`, `handoff.expired`, `handoff.completed`,
`award.offered`, `request.submitted`, `request.approved`, `request.declined`, `request.paid`,
`request.receipt_submitted`, `request.closed`. Request events carry ids, amounts, status and route only
(`toRequestWebhookPayload`); names, descriptions and documents stay in the dashboard.

## Jobs

`enqueue(type, payload, { runAt?, dedupeKey?, maxAttempts? })` writes to `jobs`; handlers are registered
per domain in `src/server/<domain>/jobs.ts` and collected in `src/server/jobs/registry.ts`. One job type has
exactly one handler; cross-domain reactions use purpose-specific job types (for example the payments
service enqueues `donation.payment_updated` or `invoice.payment_updated` depending on what was paid). Recurring
work (`retention.purge`, `handoff.expire_holds`, `verification.expire`, `acknowledgment.annual`,
`webhook.retry`, and hourly `request.expire`, `request.receipt_reminders` and `disbursement.sweep`) is scheduled by
`scheduleRecurring()`. Purchase requests also use `request.verification_updated` { requestId, verificationId } (queued
by the verifications service when a linked check changes) and `disbursement.sync` { disbursementId } (scheduled for
when a payout is expected to settle).

## Testing

- Unit tests sit next to the code (`*.test.ts`) and run with `npm test` (Vitest).
- Service tests use `useTestDb()` from `tests/helpers/db.ts` (a fresh in-memory Postgres per file).
- End-to-end tests are in `tests/e2e` (Playwright) and run against a dev server on the embedded database.
- Fixtures are synthetic only. No real family documents, ever.
