CREATE TABLE "nda_alerts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "nda_alerts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"freelancer_project_id" bigint NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nda_alerts_status_chk" CHECK ("nda_alerts"."status" in ('pending', 'sent', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "bid_settings" ADD COLUMN "nda_signer" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "nda_alerts_project_uq" ON "nda_alerts" USING btree ("freelancer_project_id");--> statement-breakpoint
CREATE INDEX "nda_alerts_due_idx" ON "nda_alerts" USING btree ("next_attempt_at") WHERE "nda_alerts"."status" = 'pending';