CREATE TABLE "stipend_signups" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"company" text NOT NULL,
	"website" text,
	"offerings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"families" text NOT NULL,
	"state" text NOT NULL,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "stipend_signups_email_uq" ON "stipend_signups" USING btree ("email");