CREATE TABLE "stipend_signups" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"company" text NOT NULL,
	"team_size" text NOT NULL,
	"country" text NOT NULL,
	"allowances" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"monthly_per_person_cents" bigint NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "stipend_signups_email_uq" ON "stipend_signups" USING btree ("email");