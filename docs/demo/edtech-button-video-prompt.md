# Video Bot Prompt: Passport "Pay with a Federal Scholarship" Checkout Demo (48s)

Use this prompt to generate a crisp, 45 to 50 second product demo video showing how an EdTech SaaS customer (a parent) clicks the **Passport** button at checkout, verifies once in seconds, and gets instant scholarship approval ($0 out of pocket).

Designed to be attached directly to cold X DMs to EdTech SaaS founders and embedded on the Passport landing page.

---

## Copy-Paste Master Prompt (Drop Straight Into Your Video Bot)

```text
Create a sleek, high-contrast 48-second SaaS product demo video (1920x1080, 16:9, 60fps) for "Passport", a drop-in checkout button ("TrueMed for federal K-12 education scholarships under IRC Section 25F / ECCA").

AUDIENCE: K-12 EdTech SaaS founders watching in an X DM (assume 50% watch on mute, so bold kinetic UI states and crisp top/bottom captions must carry the entire story visually).

VISUAL IDENTITY (STRICT):
- Clean light-mode fintech aesthetic (Stripe + Linear + TrueMed polish). No dark cyber neon, no stock footage, no 3D cartoon avatars, no cheesy transitions.
- Palette:
  - Canvas background: #F6F7F7
  - Card surfaces: #FFFFFF with 1px borders (#DEE2E2) and subtle floating shadow
  - Primary text: #161B1D, Secondary text: #4C5659
  - Passport Brand Primary (petrol teal): #174F60 (hover #133F4D, soft tint #EEF6F8)
  - Verified Success Green: #1E7141 (soft tint #EEF8F1)
  - Subtle Marigold Accent (badges only): #D4921A (soft tint #FEF8E8)
- Typography:
  - Headlines & big dollar totals: Editorial Serif (Iowan Old Style / Charter / Georgia)
  - UI & controls: Clean geometric sans (Inter, medium/semibold)
  - Dollar figures, limits, codes, tags: Monospace (JetBrains Mono / SF Mono)
- Motion: Smooth cubic-bezier(0.2, 0, 0, 1), crisp mouse cursor with subtle click ripples, realistic fast typing, zero sluggish pauses. Subtle tasteful UI click/chime SFX synced to clicks and checkmarks.
- Include a tiny, unobtrusive pill in the top-right corner of the browser frame: "Interactive Product Demo · Q1 2027 Flow".

STORYBOARD & EXACT TIMING (48 SECONDS TOTAL):

SCENE 1 (0:00 - 0:07) | THE PAYWALL & THE BUTTON
- Screen: A clean, realistic fictional EdTech SaaS checkout page: "NovaMath AI Tutor: Annual K-12 Mastery Plan ($399.00 / year)".
- Left side: Order summary ("NovaMath AI Tutor (Grades 3-12)", "$399.00/yr", "Unlimited 1-on-1 AI math tutoring").
- Right side: Standard Stripe-style checkout card with "Card number" inputs at the bottom, Apple Pay button at top, and directly underneath a prominent petrol-teal (#174F60) button with a small Passport mark:
  [  Pay $0 with a Federal Scholarship  ]
  Subtext under button: "Powered by Passport · ~96% of K-12 families qualify"
- Action: Cursor starts toward the Credit Card box, pauses for 0.6s, then smoothly moves up and clicks "Pay $0 with a Federal Scholarship".
- On-screen caption (bottom pill, dark ink #161B1D, crisp white text):
  "96% of K-12 families qualify for federal scholarships in 2027. Give them a 1-click button at checkout."

SCENE 2 (0:07 - 0:15) | INSTANT ELIGIBILITY CHECK (IN-MODAL, NO REDIRECT)
- Screen: A sleek centered Passport modal (white card, 16px radius, dimmed backdrop) opens right over NovaMath's checkout. Header: "Passport · Federal Scholarship Checkout".
- Fields animate fast:
  - Student name: "Maya Rivera (Grade 7)"
  - ZIP Code: "78701" -> auto-resolves to "Travis County, TX (Participating State ✓)"
  - Household size: "4"
- A clean callout card snaps in immediately (tinted #EEF6F8):
  "2027 IRS Limit (Rev. Proc. 2026-39): $403,200 / yr"
  Badge: "Eligible household ceiling · Verified"
- Cursor clicks "Continue ->".
- On-screen caption:
  "Parents never leave your checkout. Passport checks official IRS limits by county and household size."

SCENE 3 (0:15 - 0:25) | 1-CLICK INCOME VERIFICATION (VERIFY ONCE)
- Screen (inside same modal): Step 2 of 3: "Verify 2026 household income once".
- Shows two clean options:
  1. [Highlighted / Clicked] "Connect payroll instantly (Plaid)" (badge: "15 seconds")
  2. "Upload W-2, tax return, or SNAP letter"
- Cursor clicks "Connect payroll instantly". A fast, clean Plaid-style mini connect animation runs (Employer: "Austin Health Partners" -> "Connected ✓" -> "2026 Gross Wages: $84,200").
- Instantly transforms into a sleek green verified Passport card (#EEF8F1 border #B2DFC1):
  "Household Verified · Under 300% Limit ✓"
  "Signed audit packet generated · Reusable Passport saved for future apps"
- On-screen caption:
  "Verify once via payroll or W-2. Passport generates a tamper-proof audit pack for the SGO."

SCENE 4 (0:25 - 0:34) | INSTANT SGO APPROVAL -> $0 DUE TODAY
- Screen (inside same modal): Step 3 of 3: "Routing to Partner SGO".
- Shows partner SGO card: "Hometown Scholarships (Partner SGO)" with 3 rapid animated checkmarks (0.6s apart):
  1. "Income & household verified ✓"
  2. "Qualified K-12 expense (§25F / §530) ✓"
  3. "Scholarship approved: $399.00 ✓"
- Modal closes cleanly back to NovaMath's checkout screen.
- On NovaMath's order summary, "$399.00" strikes through smoothly and animates to "$0.00 due today", with a green confirmation banner:
  "Paid in full via Federal Scholarship ($399.00) · Welcome to NovaMath!"
- On-screen caption:
  "Partner SGO approves the scholarship in seconds. The parent pays $0 and starts immediately."

SCENE 5 (0:34 - 0:42) | THE EDTECH FOUNDER VIEW (MONEY + 1-LINE INSTALL)
- Screen: Smooth horizontal wipe to a clean split view:
  - Left card ("Passport Partner Dashboard"): Shows a live payout row popping in at the top:
    "Maya Rivera · NovaMath Annual · $399.00 · Status: Guaranteed SGO Payout ✓"
    KPI counter ticks up: "Scholarship Revenue Unlocked: $48,200" | "Checkout Conversion Lift: +31%"
  - Right card ("Drop-in Integration"): Crisp monospace code snippet block:
    <script src="https://cdn.usepassport.dev/button.js"></script>
    <passport-button vendor="novamath" amount="39900" />
- On-screen caption:
  "One line of code. Zero SGO paperwork. Paid straight to your account."

SCENE 6 (0:42 - 0:48) | END CARD & CTA
- Screen: Clean #F6F7F7 canvas with centered petrol-teal Passport mark and crisp editorial serif headline:
  "Passport"
  "The federal scholarship button for K-12 software."
- Subline (Inter, muted ink):
  "~96% of K-12 families qualify · 31+ participating states · Launching Q1 2027"
- Bottom pill button visual: "Become a Founding EdTech Partner"
- Hold clean for 2.5 seconds at the end.

VOICEOVER SCRIPT (Confident, crisp, modern startup founder tone, ~155 WPM, no hypey radio voice):
- [0:00] "Starting in 2027, ninety-six percent of K-12 families in over thirty states qualify for federal education scholarships."
- [0:07] "With Passport, you drop one button into your checkout so parents can get your product for zero dollars out of pocket."
- [0:15] "Right inside your checkout, a parent checks their county limit, connects payroll or uploads a W-2, and verifies their income once."
- [0:25] "Passport packages the IRS audit proof, routes it to a partnered SGO, and approves the scholarship on the spot. The parent pays zero and unlocks your app immediately."
- [0:34] "You get paid in full, with zero SGO paperwork, from one line of code."
- [0:42] "Passport. Turn federal scholarship dollars into your highest-converting checkout button."
```

---

## Technical / Bot-Specific Notes

- **If using a code-driven renderer (Remotion / Playwright + FFmpeg):**
  - Build the mock checkout + modal as clean HTML/React components using the exact hex tokens in `src/app/globals.css`.
  - Render at `1920x1080` at `60fps`, export H.264 `.mp4` (`-crf 18 -pix_fmt yuv420p -movflags +faststart`) so X plays it crisply with zero compression smear on UI text.
  - Keep file size under `15 MB` for instant autoplay in X DMs.
- **If using Higgsfield / voiceover tooling already in this repo:**
  - Same voice setup as `docs/demo/README.md` (Higgsfield Seed Audio preset "Holden" at `--tempo 1.08`, or Kokoro local TTS).
  - Read `$399.00` as "three hundred ninety-nine dollars", `§25F` as "section twenty-five F", `SGO` as "S-G-O", `K-12` as "K through twelve".
- **Optional Square (1:1, 1080x1080) cut:**
  - If posting publicly on X timeline in addition to DMs, crop/reflow the modal centered in `1080x1080` so it takes up maximum mobile feed height.
