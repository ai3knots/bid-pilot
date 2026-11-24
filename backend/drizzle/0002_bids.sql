CREATE TABLE "bid_attempts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bid_attempts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"bid_id" bigint NOT NULL,
	"attempt_no" integer NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"http_status" integer,
	"error_code" text,
	"retryable" boolean DEFAULT false NOT NULL,
	"outcome" text NOT NULL,
	CONSTRAINT "bid_attempts_outcome_chk" CHECK ("bid_attempts"."outcome" in ('success', 'simulated', 'retry', 'skip', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "bids" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "bids_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"project_id" bigint,
	"freelancer_project_id" bigint NOT NULL,
	"project_title" text NOT NULL,
	"project_posted_at" timestamp with time zone NOT NULL,
	"currency_code" text NOT NULL,
	"budget_min" numeric(14, 2),
	"budget_max" numeric(14, 2),
	"avg_bid_at_bid" numeric(14, 2),
	"bid_count_at_bid" integer,
	"source" text NOT NULL,
	"kind" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"period_days" integer NOT NULL,
	"description" text NOT NULL,
	"template_ids" bigint[] DEFAULT '{}'::bigint[] NOT NULL,
	"status" text NOT NULL,
	"freelancer_bid_id" bigint,
	"error_code" text,
	"placed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bids_status_chk" CHECK ("bids"."status" in ('pending', 'placed', 'simulated', 'failed')),
	CONSTRAINT "bids_source_chk" CHECK ("bids"."source" in ('autobid', 'quick', 'custom_ui', 'external')),
	CONSTRAINT "bids_kind_chk" CHECK ("bids"."kind" in ('ai', 'basic')),
	CONSTRAINT "bids_amount_chk" CHECK ("bids"."amount" > 0 and "bids"."period_days" between 1 and 365)
);
--> statement-breakpoint
ALTER TABLE "bid_attempts" ADD CONSTRAINT "bid_attempts_bid_id_bids_id_fk" FOREIGN KEY ("bid_id") REFERENCES "public"."bids"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bid_attempts_bid_attempt_uq" ON "bid_attempts" USING btree ("bid_id","attempt_no");--> statement-breakpoint
CREATE UNIQUE INDEX "bids_account_project_uq" ON "bids" USING btree ("account_id","freelancer_project_id");--> statement-breakpoint
CREATE INDEX "bids_account_created_idx" ON "bids" USING btree ("account_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "bids_pending_idx" ON "bids" USING btree ("created_at") WHERE "bids"."status" = 'pending';