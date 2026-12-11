import { bigint, boolean, index, integer, jsonb, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { createdAt, pk, ts, updatedAt, type Mode } from "./_shared";
import { objects, organizations, users } from "./core";
import type { RequestCategory } from "./request";
import type { VendorType, InvoiceStatus } from "./business";

/* SGO standing auto-approval policies ----------------------------------------------------------------- */

/**
 * Standing scholarship approval policy authorized by an SGO admin.
 *
 * Disabled by default (`enabled = false`). When an SGO explicitly enables and funds a standing policy,
 * verified households whose expense matches the SGO's pre-approved categories, vendor types, and caps
 * receive an immediate award backed by the SGO's own standing rule — never an unapproved platform override.
 * Every auto-award records `policyVersion`, atomically reserves budget (`FOR UPDATE`), and writes an audit entry.
 */
export const sgoAutoApprovalPolicies = pgTable(
  "sgo_auto_approval_policies",
  {
    id: pk(),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    enabled: boolean("enabled").notNull().default(false),
    policyVersion: integer("policy_version").notNull().default(1),
    /** Maximum cumulative auto-awarded cents under this standing pool. */
    budgetCapCents: bigint("budget_cap_cents", { mode: "number" }).notNull().default(0),
    /** Cents currently reserved/spent by non-revoked auto-awards under this pool. */
    budgetReservedCents: bigint("budget_reserved_cents", { mode: "number" }).notNull().default(0),
    /** Maximum single auto-award in cents. */
    maxAwardCents: bigint("max_award_cents", { mode: "number" }).notNull().default(100_000),
    /** Maximum cumulative auto-awarded cents per student in one calendar year. */
    maxPerStudentYearCents: bigint("max_per_student_year_cents", { mode: "number" }).notNull().default(500_000),
    /** Allowed §530 expense categories. Null means all non-"other" categories. */
    allowedCategories: jsonb("allowed_categories").$type<RequestCategory[]>(),
    /** Allowed partner business vendor types for point-of-booking handoffs. Null means all partnered businesses. */
    allowedVendorTypes: jsonb("allowed_vendor_types").$type<VendorType[]>(),
    /** For purchase requests: require vendor to be pre-approved by this SGO before auto-approving. */
    requirePreApprovedVendor: boolean("require_pre_approved_vendor").notNull().default(true),
    /** Require an unambiguous `eligible` verification with a signed evidence pack (never auto-approve needs_review). */
    requireUnambiguousEligible: boolean("require_unambiguous_eligible").notNull().default(true),
    /** If true and a live/sandbox disbursement provider is configured, issue a card or vendor payout immediately on request auto-approval. */
    autoIssueDisbursement: boolean("auto_issue_disbursement").notNull().default(false),
    defaultPaymentMethod: text("default_payment_method")
      .$type<"direct_to_vendor" | "qualified_digital_wallet" | "reimbursement" | "other">()
      .notNull()
      .default("direct_to_vendor"),
    authorizedByUserId: text("authorized_by_user_id").references(() => users.id),
    authorizedAt: ts("authorized_at"),
    authorizationNote: text("authorization_note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("sgo_auto_policies_org_mode_uq").on(t.sgoOrgId, t.mode)],
);

/* External SGO platform connectors (SFT, ClassWallet, Webhook bridge) --------------------------------- */

export type SgoConnectorKind = "sft_bridge" | "classwallet_bridge" | "webhook_bridge" | "sandbox_instant";
export type SgoConnectorStatus = "active" | "disabled";

/**
 * Outbound + inbound bridge to an external SGO operations platform (e.g. Students First Technologies / SFT,
 * ClassWallet, or an SGO's custom decision webhook). Credentials are stored encrypted at rest.
 */
export const sgoConnectors = pgTable(
  "sgo_connectors",
  {
    id: pk(),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    kind: text("kind").$type<SgoConnectorKind>().notNull(),
    name: text("name").notNull(),
    status: text("status").$type<SgoConnectorStatus>().notNull().default("active"),
    endpointUrl: text("endpoint_url"),
    /** Encrypted API key / bearer token (encryptField purpose "sgo-connector-key"). */
    apiKeyEnc: text("api_key_enc"),
    /** Encrypted HMAC-SHA256 secret used to sign outbound packets and verify inbound callbacks. */
    webhookSecretEnc: text("webhook_secret_enc"),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    lastSuccessAt: ts("last_success_at"),
    lastError: text("last_error"),
    createdBy: text("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("sgo_connectors_org_mode_idx").on(t.sgoOrgId, t.mode, t.status)],
);

export type SgoConnectorRequestStatus = "pending" | "approved" | "declined" | "failed";

/** Tracks each verification/handoff/request decision packet dispatched to an external SGO platform. */
export const sgoConnectorRequests = pgTable(
  "sgo_connector_requests",
  {
    id: pk(),
    connectorId: text("connector_id")
      .notNull()
      .references(() => sgoConnectors.id),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    handoffId: text("handoff_id"),
    requestId: text("request_id"),
    verificationId: text("verification_id"),
    externalRequestId: text("external_request_id"),
    status: text("status").$type<SgoConnectorRequestStatus>().notNull().default("pending"),
    awardAmountCents: bigint("award_amount_cents", { mode: "number" }),
    decisionReason: text("decision_reason"),
    requestPayload: jsonb("request_payload").$type<Record<string, unknown>>().notNull().default({}),
    responsePayload: jsonb("response_payload").$type<Record<string, unknown>>(),
    decidedAt: ts("decided_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("sgo_connector_requests_connector_idx").on(t.connectorId, t.status),
    index("sgo_connector_requests_handoff_idx").on(t.handoffId),
    index("sgo_connector_requests_request_idx").on(t.requestId),
  ],
);

/* Giving Circles (community / alumni donor circles without earmarking) -------------------------------- */

export type GivingCircleBeneficiaryKind = "school_community" | "youth_program" | "alumni_cohort" | "general_fund";
export type GivingCircleStatus = "active" | "paused" | "archived";

/**
 * Community giving circle hosted on top of an eligible SGO's §25F giving flow.
 *
 * Gifts made through a circle page go directly to the listed SGO's segregated §25F account. Donors may NEVER
 * earmark a gift for a specific student; the SGO retains full legal discretion over all scholarship awards.
 */
export const givingCircles = pgTable(
  "giving_circles",
  {
    id: pk(),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    /** Community/program championed by the circle (e.g. "Hack Club Austin", "Northside STEM"). Not an individual student. */
    beneficiaryName: text("beneficiary_name").notNull(),
    beneficiaryKind: text("beneficiary_kind").$type<GivingCircleBeneficiaryKind>().notNull().default("youth_program"),
    description: text("description"),
    goalCents: bigint("goal_cents", { mode: "number" }),
    status: text("status").$type<GivingCircleStatus>().notNull().default("active"),
    createdBy: text("created_by").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("giving_circles_slug_uq").on(t.slug),
    index("giving_circles_org_idx").on(t.sgoOrgId, t.mode, t.status),
  ],
);

/* SGO administrative fee invoicing -------------------------------------------------------------------- */

/**
 * Invoice to an SGO for accrued platform/request fees (paid from SGO operating/administrative funds,
 * NEVER deducted from §25F segregated contributions or scholarship awards).
 */
export const sgoFeeInvoices = pgTable(
  "sgo_fee_invoices",
  {
    id: pk(),
    sgoOrgId: text("sgo_org_id")
      .notNull()
      .references(() => organizations.id),
    mode: text("mode").$type<Mode>().notNull().default("test"),
    number: text("number").notNull(),
    status: text("status").$type<InvoiceStatus>().notNull().default("draft"),
    periodStart: text("period_start"),
    periodEnd: text("period_end"),
    totalCents: bigint("total_cents", { mode: "number" }).notNull().default(0),
    processor: text("processor").$type<"sandbox" | "stripe">().notNull().default("sandbox"),
    processorInvoiceId: text("processor_invoice_id"),
    hostedUrl: text("hosted_url"),
    pdfObjectId: text("pdf_object_id").references(() => objects.id),
    dueAt: ts("due_at"),
    issuedAt: ts("issued_at"),
    paidAt: ts("paid_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sgo_fee_invoices_number_uq").on(t.number), index("sgo_fee_invoices_org_idx").on(t.sgoOrgId, t.status)],
);

export const sgoFeeInvoiceLines = pgTable(
  "sgo_fee_invoice_lines",
  {
    id: pk(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => sgoFeeInvoices.id),
    feeLedgerId: text("fee_ledger_id"),
    description: text("description").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("sgo_fee_invoice_lines_invoice_idx").on(t.invoiceId)],
);
