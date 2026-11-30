CREATE TABLE "purchase_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"household_id" text NOT NULL,
	"student_member_id" text NOT NULL,
	"sgo_org_id" text NOT NULL,
	"vendor_id" text NOT NULL,
	"verification_id" text,
	"award_id" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"category" text NOT NULL,
	"description" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"service_period_start" text,
	"service_period_end" text,
	"vendor_reference" text,
	"vendor_reference_key" text,
	"vendor_price_url" text,
	"already_paid" boolean DEFAULT false NOT NULL,
	"charged_by_student_school" boolean DEFAULT false NOT NULL,
	"statement_consent_id" text,
	"student_not_covered" boolean DEFAULT false NOT NULL,
	"submitted_at" timestamp with time zone,
	"review_started_at" timestamp with time zone,
	"more_info" jsonb,
	"more_info_requested_at" timestamp with time zone,
	"more_info_answer" text,
	"more_info_answered_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"decided_by" text,
	"decline_code" text,
	"decline_reason" text,
	"approved_amount_cents" bigint,
	"route" text,
	"approval_notes" text,
	"charged_by_student_school_decided" boolean,
	"duplicate_acknowledgement" jsonb,
	"related_party_acknowledgement" jsonb,
	"canceled_at" timestamp with time zone,
	"canceled_by" text,
	"cancel_reason" text,
	"expired_at" timestamp with time zone,
	"expired_reason" text,
	"receipt_due_at" timestamp with time zone,
	"receipt_received_at" timestamp with time zone,
	"paid_amount_cents" bigint,
	"paid_at" timestamp with time zone,
	"excess_cents" bigint DEFAULT 0 NOT NULL,
	"excess_returned_cents" bigint DEFAULT 0 NOT NULL,
	"closed_at" timestamp with time zone,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "request_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"household_id" text NOT NULL,
	"kind" text NOT NULL,
	"object_id" text NOT NULL,
	"sha256" text NOT NULL,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"size" bigint NOT NULL,
	"uploaded_by_type" text NOT NULL,
	"uploaded_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"removed_by" text
);
--> statement-breakpoint
CREATE TABLE "request_events" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"type" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sgo_vendor_approvals" (
	"id" text PRIMARY KEY NOT NULL,
	"sgo_org_id" text NOT NULL,
	"vendor_id" text NOT NULL,
	"status" text NOT NULL,
	"basis" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendors" (
	"id" text PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'test' NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"website_url" text,
	"website_host" text,
	"contact_email" text,
	"contact_phone" text,
	"city" text,
	"state" text,
	"status" text DEFAULT 'new' NOT NULL,
	"status_note" text,
	"status_changed_by" text,
	"status_changed_at" timestamp with time zone,
	"merged_into_id" text,
	"merged_at" timestamp with time zone,
	"claimed_by_org_id" text,
	"claimed_at" timestamp with time zone,
	"claimed_by" text,
	"refund_terms_accepted_at" timestamp with time zone,
	"refund_terms_accepted_by" text,
	"refund_terms_copy_version" text,
	"refund_terms_sha256" text,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sgo_profiles" ADD COLUMN "accepts_requests" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sgo_profiles" ADD COLUMN "request_note" text;--> statement-breakpoint
ALTER TABLE "sgo_profiles" ADD COLUMN "receipt_window_days" integer;--> statement-breakpoint
ALTER TABLE "sgo_profiles" ADD COLUMN "allowed_request_categories" jsonb;--> statement-breakpoint
ALTER TABLE "awards" ADD COLUMN "request_id" text;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_student_member_id_household_members_id_fk" FOREIGN KEY ("student_member_id") REFERENCES "public"."household_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_verification_id_verifications_id_fk" FOREIGN KEY ("verification_id") REFERENCES "public"."verifications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_award_id_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."awards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_statement_consent_id_consents_id_fk" FOREIGN KEY ("statement_consent_id") REFERENCES "public"."consents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_documents" ADD CONSTRAINT "request_documents_request_id_purchase_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_documents" ADD CONSTRAINT "request_documents_household_id_households_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."households"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_documents" ADD CONSTRAINT "request_documents_object_id_objects_id_fk" FOREIGN KEY ("object_id") REFERENCES "public"."objects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_documents" ADD CONSTRAINT "request_documents_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_documents" ADD CONSTRAINT "request_documents_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "request_events" ADD CONSTRAINT "request_events_request_id_purchase_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."purchase_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_vendor_approvals" ADD CONSTRAINT "sgo_vendor_approvals_sgo_org_id_organizations_id_fk" FOREIGN KEY ("sgo_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_vendor_approvals" ADD CONSTRAINT "sgo_vendor_approvals_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sgo_vendor_approvals" ADD CONSTRAINT "sgo_vendor_approvals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_status_changed_by_users_id_fk" FOREIGN KEY ("status_changed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_claimed_by_org_id_organizations_id_fk" FOREIGN KEY ("claimed_by_org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_claimed_by_users_id_fk" FOREIGN KEY ("claimed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_refund_terms_accepted_by_users_id_fk" FOREIGN KEY ("refund_terms_accepted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchase_requests_queue_idx" ON "purchase_requests" USING btree ("sgo_org_id","mode","status","submitted_at");--> statement-breakpoint
CREATE INDEX "purchase_requests_household_idx" ON "purchase_requests" USING btree ("household_id","created_at");--> statement-breakpoint
CREATE INDEX "purchase_requests_duplicate_idx" ON "purchase_requests" USING btree ("student_member_id","vendor_id");--> statement-breakpoint
CREATE INDEX "purchase_requests_status_updated_idx" ON "purchase_requests" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "purchase_requests_verification_idx" ON "purchase_requests" USING btree ("verification_id");--> statement-breakpoint
CREATE INDEX "purchase_requests_vendor_idx" ON "purchase_requests" USING btree ("vendor_id");--> statement-breakpoint
CREATE INDEX "request_documents_request_idx" ON "request_documents" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE INDEX "request_events_request_idx" ON "request_events" USING btree ("request_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "sgo_vendor_approvals_uq" ON "sgo_vendor_approvals" USING btree ("sgo_org_id","vendor_id");--> statement-breakpoint
CREATE INDEX "sgo_vendor_approvals_vendor_idx" ON "sgo_vendor_approvals" USING btree ("vendor_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendors_mode_host_uq" ON "vendors" USING btree ("mode","website_host") WHERE "vendors"."website_host" is not null and "vendors"."merged_into_id" is null;--> statement-breakpoint
CREATE INDEX "vendors_mode_name_state_idx" ON "vendors" USING btree ("mode","normalized_name","state");--> statement-breakpoint
CREATE INDEX "vendors_claimed_idx" ON "vendors" USING btree ("claimed_by_org_id");--> statement-breakpoint
CREATE INDEX "vendors_status_idx" ON "vendors" USING btree ("mode","status");--> statement-breakpoint
CREATE INDEX "awards_request_idx" ON "awards" USING btree ("request_id");