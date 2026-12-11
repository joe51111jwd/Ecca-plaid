CREATE TABLE "giving_circles" (
	"id" text PRIMARY KEY NOT NULL,
	"sgo_org_id" text NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"beneficiary_name" text NOT NULL,
	"beneficiary_kind" text DEFAULT 'youth_program' NOT NULL,
	"description" text,
	"goal_cents" bigint,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sgo_auto_approval_policies" (
	"id" text PRIMARY KEY NOT NULL,
	"sgo_org_id" text NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"policy_version" integer DEFAULT 1 NOT NULL,
	"budget_cap_cents" bigint DEFAULT 0 NOT NULL,
	"budget_reserved_cents" bigint DEFAULT 0 NOT NULL,
	"max_award_cents" bigint DEFAULT 100000 NOT NULL,
	"max_per_student_year_cents" bigint DEFAULT 500000 NOT NULL,
	"allowed_categories" jsonb,
	"allowed_vendor_types" jsonb,
	"require_pre_approved_vendor" boolean DEFAULT true NOT NULL,
	"require_unambiguous_eligible" boolean DEFAULT true NOT NULL,
	"auto_issue_disbursement" boolean DEFAULT false NOT NULL,
	"default_payment_method" text DEFAULT 'direct_to_vendor' NOT NULL,
	"authorized_by_user_id" text,
	"authorized_at" timestamp with time zone,
	"authorization_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sgo_connector_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"connector_id" text NOT NULL,
	"sgo_org_id" text NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"handoff_id" text,
	"request_id" text,
	"verification_id" text,
	"external_request_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"award_amount_cents" bigint,
	"decision_reason" text,
	"request_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"response_payload" jsonb,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sgo_connectors" (
	"id" text PRIMARY KEY NOT NULL,
	"sgo_org_id" text NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"endpoint_url" text,
	"api_key_enc" text,
	"webhook_secret_enc" text,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_success_at" timestamp with time zone,
	"last_error" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sgo_fee_invoice_lines" (
	"id" text PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"fee_ledger_id" text,
	"description" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sgo_fee_invoices" (
	"id" text PRIMARY KEY NOT NULL,
	"sgo_org_id" text NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"number" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"period_start" text,
	"period_end" text,
	"total_cents" bigint DEFAULT 0 NOT NULL,
	"processor" text DEFAULT 'sandbox' NOT NULL,
	"processor_invoice_id" text,
	"hosted_url" text,
	"pdf_object_id" text,
	"due_at" timestamp with time zone,
	"issued_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "awards" ADD COLUMN "auto_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "awards" ADD COLUMN "auto_policy_version" integer;--> statement-breakpoint
ALTER TABLE "checkout_sessions" ADD COLUMN "giving_circle_id" text;--> statement-breakpoint
ALTER TABLE "donations" ADD COLUMN "giving_circle_id" text;--> statement-breakpoint
ALTER TABLE "business_profiles" ADD COLUMN "payout_account_id" text;--> statement-breakpoint
ALTER TABLE "business_profiles" ADD COLUMN "monthly_platform_fee_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "expense_category" text;--> statement-breakpoint
ALTER TABLE "handoffs" ADD COLUMN "instant_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "auto_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "auto_policy_version" integer;--> statement-breakpoint
ALTER TABLE "giving_circles" ADD CONSTRAINT "giving_circles_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "giving_circles" ADD CONSTRAINT "giving_circles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_auto_approval_policies" ADD CONSTRAINT "sgo_auto_approval_policies_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_auto_approval_policies" ADD CONSTRAINT "sgo_auto_approval_policies_authorized_by_user_id_users_id_fk" FOREIGN KEY ("authorized_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_connector_requests" ADD CONSTRAINT "sgo_connector_requests_connector_id_sgo_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."sgo_connectors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_connector_requests" ADD CONSTRAINT "sgo_connector_requests_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_connectors" ADD CONSTRAINT "sgo_connectors_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_connectors" ADD CONSTRAINT "sgo_connectors_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_fee_invoice_lines" ADD CONSTRAINT "sgo_fee_invoice_lines_invoice_id_sgo_fee_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."sgo_fee_invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_fee_invoices" ADD CONSTRAINT "sgo_fee_invoices_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_fee_invoices" ADD CONSTRAINT "sgo_fee_invoices_pdf_object_id_objects_id_fk" FOREIGN KEY ("pdf_object_id") REFERENCES "public"."objects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "giving_circles_slug_uq" ON "giving_circles" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "giving_circles_org_idx" ON "giving_circles" USING btree ("sgo_org_id","mode","status");--> statement-breakpoint
CREATE UNIQUE INDEX "sgo_auto_policies_org_mode_uq" ON "sgo_auto_approval_policies" USING btree ("sgo_org_id","mode");--> statement-breakpoint
CREATE INDEX "sgo_connector_requests_connector_idx" ON "sgo_connector_requests" USING btree ("connector_id","status");--> statement-breakpoint
CREATE INDEX "sgo_connector_requests_handoff_idx" ON "sgo_connector_requests" USING btree ("handoff_id");--> statement-breakpoint
CREATE INDEX "sgo_connector_requests_request_idx" ON "sgo_connector_requests" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "sgo_connectors_org_mode_idx" ON "sgo_connectors" USING btree ("sgo_org_id","mode","status");--> statement-breakpoint
CREATE INDEX "sgo_fee_invoice_lines_invoice_idx" ON "sgo_fee_invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sgo_fee_invoices_number_uq" ON "sgo_fee_invoices" USING btree ("number");--> statement-breakpoint
CREATE INDEX "sgo_fee_invoices_org_idx" ON "sgo_fee_invoices" USING btree ("sgo_org_id","status");