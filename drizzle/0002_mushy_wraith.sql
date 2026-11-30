CREATE TABLE "disbursements" (
	"id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"sgo_org_id" text NOT NULL,
	"request_id" text NOT NULL,
	"award_id" text,
	"vendor_id" text NOT NULL,
	"route" text NOT NULL,
	"method" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"amount_cents" bigint NOT NULL,
	"settled_amount_cents" bigint,
	"provider" text NOT NULL,
	"provider_ref" text,
	"provider_status" text,
	"expires_at" timestamp with time zone,
	"card_brand" text,
	"card_last4" text,
	"card_exp_month" integer,
	"card_exp_year" integer,
	"card_merchant_lock" jsonb,
	"card_declines" integer DEFAULT 0 NOT NULL,
	"external_reference" text,
	"paid_on" text,
	"proof_document_id" text,
	"payout_speed" text,
	"vendor_fee_bps" integer DEFAULT 0 NOT NULL,
	"vendor_fee_cents" bigint DEFAULT 0 NOT NULL,
	"fee_structure" text DEFAULT 'none' NOT NULL,
	"sgo_fee_bps" integer DEFAULT 0 NOT NULL,
	"duplicate_check" jsonb,
	"failure_reason" text,
	"vendor_dispute_code" text,
	"vendor_dispute_note" text,
	"settled_at" timestamp with time zone,
	"canceled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "request_receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"document_id" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"accepted_amount_cents" bigint,
	"reject_reason" text,
	"submitted_by_type" text NOT NULL,
	"submitted_by_user_id" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "request_refunds" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"sgo_org_id" text NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"amount_cents" bigint NOT NULL,
	"reference" text NOT NULL,
	"received_on" text NOT NULL,
	"recorded_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_acceptances" (
	"id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"vendor_id" text NOT NULL,
	"pay_link_id" text NOT NULL,
	"disbursement_id" text NOT NULL,
	"request_id" text NOT NULL,
	"sgo_org_id" text NOT NULL,
	"legal_name" text NOT NULL,
	"contact_name" text NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text,
	"licence_note" text,
	"locale" text NOT NULL,
	"copy_version" text NOT NULL,
	"copy_sha256" text NOT NULL,
	"vars" jsonb NOT NULL,
	"payout_speed" text NOT NULL,
	"instant_copy_version" text,
	"instant_copy_sha256" text,
	"instant_vars" jsonb,
	"ip" text,
	"user_agent" text,
	"accepted_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_pay_links" (
	"id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"sgo_org_id" text NOT NULL,
	"request_id" text NOT NULL,
	"disbursement_id" text NOT NULL,
	"vendor_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"sent_to" text NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fee_ledger" ADD COLUMN "disbursement_id" text;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "receipt_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "receipt_accepted_cents" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "receipt_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "receipt_overdue_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "receipt_reminder_stage" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "receipt_reminder_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "vendor_dispute_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "vendor_dispute_code" text;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD COLUMN "close_reason" text;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_request_id_purchase_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_award_id_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."awards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_proof_document_id_request_documents_id_fk" FOREIGN KEY ("proof_document_id") REFERENCES "public"."request_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursements" ADD CONSTRAINT "disbursements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_receipts" ADD CONSTRAINT "request_receipts_request_id_purchase_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_receipts" ADD CONSTRAINT "request_receipts_document_id_request_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."request_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_receipts" ADD CONSTRAINT "request_receipts_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_receipts" ADD CONSTRAINT "request_receipts_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_refunds" ADD CONSTRAINT "request_refunds_request_id_purchase_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_refunds" ADD CONSTRAINT "request_refunds_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_refunds" ADD CONSTRAINT "request_refunds_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_acceptances" ADD CONSTRAINT "vendor_acceptances_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_acceptances" ADD CONSTRAINT "vendor_acceptances_pay_link_id_vendor_pay_links_id_fk" FOREIGN KEY ("pay_link_id") REFERENCES "public"."vendor_pay_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_acceptances" ADD CONSTRAINT "vendor_acceptances_disbursement_id_disbursements_id_fk" FOREIGN KEY ("disbursement_id") REFERENCES "public"."disbursements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_acceptances" ADD CONSTRAINT "vendor_acceptances_request_id_purchase_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_acceptances" ADD CONSTRAINT "vendor_acceptances_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_pay_links" ADD CONSTRAINT "vendor_pay_links_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_pay_links" ADD CONSTRAINT "vendor_pay_links_request_id_purchase_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_pay_links" ADD CONSTRAINT "vendor_pay_links_disbursement_id_disbursements_id_fk" FOREIGN KEY ("disbursement_id") REFERENCES "public"."disbursements"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_pay_links" ADD CONSTRAINT "vendor_pay_links_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_pay_links" ADD CONSTRAINT "vendor_pay_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "disbursements_org_idx" ON "disbursements" USING btree ("sgo_org_id","mode","status","created_at");--> statement-breakpoint
CREATE INDEX "disbursements_request_idx" ON "disbursements" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "disbursements_expiry_idx" ON "disbursements" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "disbursements_one_active_uq" ON "disbursements" USING btree ("request_id") WHERE "disbursements"."status" in ('pending', 'awaiting_vendor', 'issued', 'processing', 'settled');--> statement-breakpoint
CREATE INDEX "request_receipts_request_idx" ON "request_receipts" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE INDEX "request_refunds_request_idx" ON "request_refunds" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "request_refunds_org_idx" ON "request_refunds" USING btree ("sgo_org_id","mode","received_on");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_acceptances_link_uq" ON "vendor_acceptances" USING btree ("pay_link_id");--> statement-breakpoint
CREATE INDEX "vendor_acceptances_vendor_idx" ON "vendor_acceptances" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_pay_links_token_uq" ON "vendor_pay_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "vendor_pay_links_disbursement_idx" ON "vendor_pay_links" USING btree ("disbursement_id");--> statement-breakpoint
CREATE INDEX "vendor_pay_links_status_idx" ON "vendor_pay_links" USING btree ("status","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "fee_ledger_disbursement_kind_uq" ON "fee_ledger" USING btree ("disbursement_id","kind");--> statement-breakpoint
CREATE INDEX "purchase_requests_receipts_idx" ON "purchase_requests" USING btree ("status","receipt_required","receipt_due_at");