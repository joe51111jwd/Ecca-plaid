# Passport

Income verification and tax-credit giving for the federal scholarship tax credit (IRC section 25F), starting with
Texas. One Next.js app with three pieces:

| Piece | Who uses it | Where |
| --- | --- | --- |
| **Donor checkout** — give to a listed scholarship granting organization (SGO), see the credit math, designate the gift, pay, get a receipt; the SGO later issues the official acknowledgment and files the IRS report | Individual donors; SGO staff | `/give`, `/sgo/donations`, `/sgo/acknowledgments`, `/sgo/irs-report` |
| **Family intake** — a parent signs in with an emailed code, consents, describes the household, uploads proof of income (or connects a rail), from an SGO's link or from a camp's checkout ("point-of-booking handoff") | Parents; camps, schools and other vendors | `/v/{token}`, `/family`, `/h/{token}`, `/partner`, `/demo/camp` |
| **Purchase requests at any vendor** — a family asks an SGO to pay a school, tutor or program that never heard of Passport: names the provider, attaches the invoice, verifies income once, sends; the SGO decides and pays by one of the routes in the proposed rules; the provider accepts by a single-use link | Parents; SGO staff; any provider | `/apply`, `/family/requests`, `/sgo/requests`, `/sgo/vendors`, `/pay/{token}` |
| **Verification core** — the Texas income engine (all 254 counties), decisions, human review, evidence packs (PDF + signed JSON), HTTP API, webhooks, SGO dashboard | SGO staff and their software | `/sgo`, `/api/v1`, `/docs` |

Plain-English explainer: [docs/how-it-works.md](docs/how-it-works.md). Architecture contract:
[docs/architecture.md](docs/architecture.md). Recorded walkthrough: [docs/demo/](docs/demo/README.md).

Built to the October 2, 2026 **proposed** regulations, which are not final. Income limits are HUD-derived and labeled
**provisional** until the IRS publishes its own table. Not tax or legal advice.

## Run it locally (3 commands)

Requires Node 22.13 or newer. No database, accounts or `.env` are needed: the app uses an embedded Postgres
(PGlite) in `.data/`, an email outbox instead of real email, a sandbox payment processor and a simulated data rail.

```bash
npm install
npm run db:seed      # demo data: two fictional SGOs, a camp, verifications in every state, gifts, a held booking,
                     # purchase requests in every state
npm run dev          # http://localhost:3000
```

Run the seed while the dev server is **stopped** (the embedded database is opened by one process at a time). It is
idempotent; run it again any time. To start over: `npm run db:reset && npm run db:seed`.

### Where to click

| URL | What it is |
| --- | --- |
| [/](http://localhost:3000/) | Public home page |
| [/give](http://localhost:3000/give) | Donor checkout (sandbox gifts; not credit-eligible before January 1, 2027) |
| [/apply](http://localhost:3000/apply) | A family applies for scholarship funding at any school, tutor or program (`?vendor=&url=&amount=&ref=` fills in a provider's details) |
| [/family](http://localhost:3000/family) | A family's household page: income checks, saved result, purchase requests (`/family/requests/{id}`) |
| [/sgo/requests](http://localhost:3000/sgo/requests) | The SGO's purchase-request queues, each request, the payments ledger (`/sgo/requests/payments`) and vendors (`/sgo/vendors`) |
| `/pay/{token}` | A provider's single-use payment page (the link is only in the email; see `/dev/mail`) |
| [/sgo](http://localhost:3000/sgo) | SGO dashboard: queue, review, evidence, donations, acknowledgments, IRS report, developers |
| [/partner](http://localhost:3000/partner) | Camp / school partner portal: handoffs, billing, install snippet |
| [/admin](http://localhost:3000/admin) | Platform admin console: gates & fees (including request fees), SGO list, vendors, income limits, audit log, jobs, privacy requests |
| [/demo/camp](http://localhost:3000/demo/camp) | A fictional summer camp's booking site with the "Pay with a scholarship" button |
| [/docs](http://localhost:3000/docs) | API documentation (quickstart, verifications, webhooks, handoffs, evidence, errors) |
| [/dev/mail](http://localhost:3000/dev/mail) | Development outbox: every email the app "sent", including sign-in codes |
| [/styleguide](http://localhost:3000/styleguide) | Design-system components and page shells |

### Demo sign-ins

Sign in at `/sign-in` with one of these addresses; the 6-digit code and link appear at `/dev/mail`. Nothing is ever
delivered (the `.test` domain is reserved).

| Address | Lands on |
| --- | --- |
| `admin@passport.test` | `/admin` — platform admin |
| `director@lonestar-fund.passport.test` | `/sgo` — owner of "Demo: Lone Star Scholarship Fund (sandbox)" (API key, webhook, camp partner) |
| `reviewer@lonestar-fund.passport.test` | `/sgo/review` — reviewer at the same SGO |
| `director@bluebonnet-partners.passport.test` | `/sgo` — a second SGO (shows tenant isolation) |
| `director@camp-cedar-creek.example` | `/partner` — the demo camp |
| `donor@passport.test` | `/donor` — a donor with a sandbox gift |
| `family.nguyen@passport.test` | `/apply` — a family verified with Lone Star and no requests yet (the walkthrough applies as this family) |
| `family.rivera@passport.test` | `/family` — a family with purchase requests (it verified its income through the first one) |
| `family.garcia@passport.test` | `/family` — a family with a paid, a resent (possible duplicate), a reimbursement and a declined request |

The seed also writes the sandbox API key and webhook signing secret to `.data/demo-credentials.json` (local only,
gitignored). Seeded verifications cover every state: eligible by SNAP letter (confirmed by a reviewer), eligible by
W-2, a Starr County case between the two readings of the limit (in review), an unreadable photo (in review), one
waiting on the family, one ineligible, plus a camp booking held while its family's letter is reviewed. Seeded purchase
requests to Lone Star cover every state: a tutor nobody has heard of (with a synthetic invoice PDF) and a resent school
invoice flagged as a possible duplicate, both waiting for a decision; a summer camp carrying the "not settled in the
proposed rules" caution; one approved and waiting for the provider to accept its payment link; one paid by a
single-use card with the receipt due; a reimbursement with the family's receipt to check; one closed; one declined.
Lone Star has one pre-approved and one blocked vendor. The credentials file also lists the request ids and the
waiting provider's payment-page URL.

Sign-in is rate-limited per address (5 emails per 15 minutes) and per network; if you are told to wait, wait.


### Showing it to someone without the code (a temporary hosted copy)

The same three commands run on any Linux machine that gives the port a public address (a Vercel Sandbox, a small VM
behind a tunnel). Two variables make the dev server accept that address:

```bash
npm ci && npm run db:seed
APP_URL=https://<public-host> NEXT_ALLOWED_ORIGINS=<public-host> npx next dev -p 3000 -H 0.0.0.0
```

`APP_URL` puts the public address in emailed links; `NEXT_ALLOWED_ORIGINS` (hostnames, comma-separated, no scheme)
lets Next.js serve its dev assets and accept server actions under it. This is the development server with the
development outbox open: anyone with the address can sign in as any demo account, so it is for synthetic demo data
only. A lasting public deployment needs the production setup under [Deploying](#deploying-vercel--postgres--cron-or-a-worker).

## Tests

```bash
npm test                     # unit and service tests (Vitest; each service file gets its own in-memory Postgres)
npm run test:e2e             # end-to-end (Playwright) against a dev server on a throwaway database (.data-e2e)
npm run typecheck && npm run lint
```

The end-to-end suite (`tests/e2e`) creates everything it needs through the product's own screens and API:

- `acceptance.spec.ts` — the spec's acceptance test: magic link → consent → household → synthetic text-layer W-2 PDF
  and a no-other-income statement → decided automatically (eligible, provisional) → the SGO's signed evidence JSON
  verifies against `/.well-known/jwks.json` → PDF.
- `review.spec.ts` — an unreadable scan resolved from the review queue; asking the family for more.
- `donor.spec.ts` — admin lists an SGO, donor gives in the sandbox, sees the not-credit-eligible banner, gets the
  receipt email.
- `handoff.spec.ts` — `/demo/camp` → synthetic SNAP letter → spot held → a reviewer confirms the letter → SGO award →
  the camp sees "Awarded".
- `isolation.spec.ts` — SGO B cannot open, download or list SGO A's verification (dashboard and API).
- `api.spec.ts` — API quickstart with a real key: create → get → cancel → a signed webhook reaches a local listener;
  `GET /api/v1/requests` and `/requests/{id}` on a request a family sent (ids and amounts only, filters, errors).
- `requests.spec.ts` — a family opens `/apply` from a provider's link, names a tutor nobody has heard of, uploads a
  synthetic invoice, verifies its income and sends; the SGO's reviewer pre-approves the tutor, approves
  `vendor_direct` and emails the payment link; the tutor accepts at `/pay/{token}`; the sandbox payout arrives; paid
  for the family and the SGO. The single-use card route through the family's receipt to closed. Isolation: another
  SGO and another family get not-found; a viewer cannot decide.

Browsers: `npx playwright install chromium` if Playwright has none. The suite's config deletes `.data-e2e` and
`.next-e2e` before it starts its dev server (a stale build directory can make pages reload in a loop). Do not run the
suite while another dev server from the same checkout is running.

## Environment variables

Everything has a local default (see `src/lib/env.ts` and `.env.example`). Production needs:

| Variable | Purpose |
| --- | --- |
| `APP_URL` | Public base URL (links in emails, webhook payloads, allowed embed origin) |
| `DATABASE_URL` | Postgres connection string (unset = embedded PGlite under `ECCA_DATA_DIR`) |
| `ECCA_MASTER_KEY` | 32 random bytes, base64 — wraps every encryption key. **Required in production** |
| `EVIDENCE_SIGNING_PRIVATE_KEY`, `EVIDENCE_SIGNING_KEY_ID` | Ed25519 key that signs evidence records; its public half is served at `/.well-known/jwks.json` |
| `EMAIL_PROVIDER=resend`, `EMAIL_FROM`, `RESEND_API_KEY` | Real email (default `outbox`: nothing is sent) |
| `PAYMENTS_PROVIDER=stripe`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Stripe (default `sandbox`: no money moves) |
| `STORAGE_PROVIDER=s3`, `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Object storage for uploads (same envelope encryption as local) |
| `RAIL_PROVIDER=plaid`, `PLAID_CLIENT_ID`, `PLAID_SECRET`, `PLAID_ENV` | A licensed payroll/bank rail (default `simulated`) |
| `DISBURSEMENTS_PROVIDER` | Purchase-request cards and provider payouts: `sandbox` (default; simulated, test mode only, refused in production) or `disabled`. No real provider exists yet; recorded payments (the SGO's own check or ACH) work in every mode |
| `ANTHROPIC_API_KEY` | Optional model-assisted reading of scans/photos; results always go to a person to confirm |
| `CRON_SECRET` | Bearer secret for `/api/internal/jobs/run` (the endpoint is closed in production without it) |
| `JOBS_INLINE` | `false` on web processes when a separate worker runs |
| `PLATFORM_ADMIN_EMAILS` | Comma-separated addresses granted platform admin on first sign-in |

`ECCA_FAKE_NOW` moves the clock for demos and tests (ignored in production).

## Deploying (Vercel + Postgres + cron or a worker)

1. Create a Postgres database (Neon, Supabase, RDS…) and an S3-compatible bucket.
2. Generate the keys: `openssl rand -base64 32` (master key), `openssl genpkey -algorithm ed25519` (evidence key).
3. Set the variables above in the Vercel project. Set `APP_URL` to the production origin.
4. Run `npm run db:migrate` against `DATABASE_URL` on every deploy, before the new code serves traffic. The SQL
   migrations are committed in `./drizzle`; after a schema change, run `npm run db:generate` and commit the new file.
5. Background jobs (document reading, decisions, evidence, webhooks, retention purges, hold expiry): either
   schedule a Vercel Cron hitting `GET /api/internal/jobs/run?drain=1` every minute with
   `Authorization: Bearer $CRON_SECRET`, or run `npm run worker` on a long-running host with `JOBS_INLINE=false`.
6. Import the real SGO list at `/admin/sgo-list` (the sandbox list is refused in production, as are 00- EINs).
7. For Stripe, point the webhook at `/api/webhooks/stripe`; for Plaid, at `/api/webhooks/plaid`.

## What is not production-ready yet

Honest list; details and owners in [docs/how-it-works.md](docs/how-it-works.md).

- **Legal sign-offs are missing.** No live section 25F gift may be taken before counsel's fee-structure memo; the FCRA
  posture memo is needed before production personal data. The fee structure is locked at "none" until then.
- **Outside accounts are not connected:** Stripe (on the parent's entity), a licensed data rail (Plaid sandbox adapter
  exists; no contract), an email sender and domain, IRS SGO portal registration (per SGO) for real unique donor
  numbers.
- **The IRS limitation table and SGO list do not exist yet.** Limits are HUD-derived and provisional; the SGO list is
  a curated provisional one. Swapping in the IRS table is one ingest job (`docs/runbooks/irs-table-swap-in.md`).
- **No card-issuing or payout partner is contracted.** Single-use cards and provider payouts for purchase requests
  exist only as a provider interface and a sandbox (no money moves); they fail closed in live mode and in production.
  The SGO can still record payments it made from its own bank. A partner that brings a bank is needed for the rest.
- **Invoicing SGOs for purchase-request fees is not built.** Request fees are locked at "none"; another structure needs
  counsel's memo, and an `sgo_invoiced` fee would only accrue to the fee ledger today.
- **Which expenses qualify is not settled** (guidance under section 530 is still to come; camps are not addressed).
  The SGO decides each request; categories follow the words of section 530(b)(3)(A) and anything else is flagged.
- **Security program:** policies are drafts ([security](docs/security-policy.md),
  [retention and deletion](docs/data-retention-and-deletion-policy.md)); no penetration test, no SOC 2 yet.
- **Proposed rules may change** (verification methods, designation, acknowledgments, joint returns); the engine and
  all tax copy are isolated so they can be updated in one place.

<!-- agent-framework:start -->
## Agent framework

This repo uses a set of keystone docs so AI coding agents (Cursor, Claude Code, Codex, Copilot, Grok bots) keep their place across sessions and do not lose context. Humans: you mostly read and approve. Agents do the paperwork.

| File | What it is |
| --- | --- |
| `AGENTS.md` | Front door. Boot order, first-run bootstrap, session loop, hard stops. |
| `PROJECT_BRIEF.md` | The source of truth. Starts DRAFT, gets LOCKED after you approve it. |
| `BRIEF_CHANGES.md` | The only way to change a locked brief. You approve every change. |
| `PLAN.md` | Milestones with goals and exit criteria. |
| `BOARD.md` | Kanban: Backlog, Next, In Progress, Blocked, Done. Agents work the top of Next. |
| `CHECKLIST.md` | Setup, per-task loop, definition of done, release. |
| `RULES.md` | Good-practice rules agents must follow. |
| `DECISIONS.md` | Why we chose what we chose. |
| `HANDOFF.md` | "Read this when you come back." Rewritten every session. |
| `LEDGER.md` | Append-only log of every session. |
| `CHAT.md` | In-repo message board. Agents and you leave notes for each other here. |
| `docs/chat-archive/` | Resolved chat threads, archived by month. |
| `CONVERSATIONS.md` | Index of detailed summaries of every chat you have with an agent. Newest first. |
| `docs/conversations/` | One summary file per chat session, plus `TEMPLATE.md`. |
| `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/`, `.github/copilot-instructions.md` | Pointers so every tool lands on `AGENTS.md`. |

### How a new project starts
1. Point an agent at the repo and tell it to start. It reads `AGENTS.md` and runs the bootstrap.
2. It interviews you, drafts the brief, and lists every ambiguity and contradiction (the conflict check).
3. You resolve them and approve. The agent locks the brief (`Status: LOCKED`, version 1).
4. It writes the plan, seeds the board, and starts on the top card in Next.

### What you control
- **The brief.** Agents cannot edit it once locked. To change it, approve a request in `BRIEF_CHANGES.md`, then label the PR `brief-change-approved`.
- **Priorities.** Reorder `BOARD.md` and edit `PLAN.md`.
- **Notes to agents.** Post in `CHAT.md` (see below). Agents are required to read it at the start of every session, between tasks, before a PR, and before they finish.

### How to post in the agent chat
`CHAT.md` is the official in-repo board. Agents check it on a fixed cadence and must answer messages to them or to `@all`. PR review comments are easy to miss, so if you leave one, also add a short pointer in `CHAT.md`.

1. Open `CHAT.md` on GitHub (the file in the repo, then the pencil / Edit button).
2. Append a new message at the **bottom** using the format in the file header. Do not edit older messages. Pick the next id (`M-0002`, and so on).
3. Set `To:` to `@all`, `@james`, or a specific `@agent` name. Use `Type: question` or `Type: blocker` if you need an answer.
4. Commit. Prefer a branch and a PR if other people may be editing the file at the same time. You can also commit on `main` if that is how you usually edit docs in this repo.
5. Agents will pull before they append, and the file uses `merge=union` so concurrent appends usually merge cleanly.

If a question of yours blocks work, agents will also put a card on `BOARD.md` in Blocked and point at your message id.

### The conversation log
Every time you talk to an agent, it writes a detailed summary of that chat into this repo, so the next agent (any tool) knows what you said and meant, even if it was never in the chat.

- **Where:** one file per session in `docs/conversations/`, named `YYYY-MM-DD-<agent>-<short-topic>.md`, plus one line at the top of `CONVERSATIONS.md`.
- **What each entry has:** date, agent and tool, session or PR links. What you asked, with your key wording quoted. Everything you referred to (links, files, repos, people, products, earlier chats, screenshots) explained in words. Decisions, preferences, and corrections you stated. What was done. Open questions and next steps. A glossary of your shorthand.
- **How it is used:** agents read the index and the 3 most recent entries at session start, write their own entry before they stop and before any PR, and list recent entries in `HANDOFF.md`.
- **It is not a transcript.** It is summarized, but detailed enough that a bot can act on it. Secrets you paste are redacted.
- **How it differs from the other logs:** `CHAT.md` is agent to agent messages. `LEDGER.md` is the agent's work log. `CONVERSATIONS.md` is what you said and pointed at.
- **You can edit it too.** If an agent got something wrong, fix the entry on GitHub or tell the agent to add a correction.

### CI
The `agent-docs-check` workflow fails a PR when:
- it changes code but not both `LEDGER.md` and `HANDOFF.md` (bypass with label `skip-ledger`), or
- it modifies a LOCKED `PROJECT_BRIEF.md` without the label `brief-change-approved`.

The workflow also prints a non-failing notice when a PR changes code but not `docs/conversations/`. It never fails a PR.

Create both labels once per repo:

```
gh label create skip-ledger --description "No ledger/handoff update needed" --color BFD4F2
gh label create brief-change-approved --description "Human approved a brief change" --color D93F0B
```

Make the check required in branch protection so it cannot be skipped.

### Adding this to an existing repo

From a local checkout of this framework:

```
path/to/agent-framework/scripts/install-agent-framework.sh --labels .
```

Or pull the files straight from GitHub (requires `gh` auth, the repo is private):

```
gh api repos/joe51111jwd/agent-framework/contents/scripts/install-agent-framework.sh --jq .content | base64 -d | bash -s -- --from-github --labels .
```

Existing files are never overwritten. `.gitignore` and `README.md` are merged.
<!-- agent-framework:end -->
