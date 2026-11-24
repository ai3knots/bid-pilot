CREATE TABLE "project_client_info" (
	"project_id" bigint PRIMARY KEY NOT NULL,
	"country_code" text,
	"country_name" text,
	"payment_verified" boolean DEFAULT false NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"deposit_made" boolean DEFAULT false NOT NULL,
	"identity_verified" boolean DEFAULT false NOT NULL,
	"rating_entire_history" numeric(4, 2),
	"rating_12_months" numeric(4, 2),
	"rating_3_months" numeric(4, 2),
	"upgrades" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "projects_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"freelancer_project_id" bigint NOT NULL,
	"posted_at" timestamp with time zone NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"type" text NOT NULL,
	"status" text,
	"currency_code" text NOT NULL,
	"exchange_rate" numeric(16, 6),
	"budget_min" numeric(14, 2),
	"budget_max" numeric(14, 2),
	"skills" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skill_ids" bigint[] DEFAULT '{}'::bigint[] NOT NULL,
	"bid_count" integer DEFAULT 0 NOT NULL,
	"bid_avg" numeric(14, 2),
	"is_local" boolean DEFAULT false NOT NULL,
	"is_hire_me" boolean DEFAULT false NOT NULL,
	"seller_kyc_required" boolean DEFAULT false NOT NULL,
	"upgrades" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stale" boolean DEFAULT false NOT NULL,
	"detection_lag_seconds" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_evaluations" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "project_evaluations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"project_id" bigint NOT NULL,
	"decision" text NOT NULL,
	"stage" integer DEFAULT 1 NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"bid_state" text DEFAULT 'none' NOT NULL,
	"scheduled_for" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_evaluations_decision_chk" CHECK ("project_evaluations"."decision" in ('pending', 'would_bid', 'skip')),
	CONSTRAINT "project_evaluations_bid_state_chk" CHECK ("project_evaluations"."bid_state" in ('none', 'scheduled', 'done', 'failed')),
	CONSTRAINT "project_evaluations_stage_chk" CHECK ("project_evaluations"."stage" in (1, 2))
);
--> statement-breakpoint
CREATE TABLE "poll_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "poll_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"outcome" text NOT NULL,
	"account_id" bigint,
	"returned" integer DEFAULT 0 NOT NULL,
	"new_projects" integer DEFAULT 0 NOT NULL,
	"stale_projects" integer DEFAULT 0 NOT NULL,
	"malformed" integer DEFAULT 0 NOT NULL,
	"evaluations" integer DEFAULT 0 NOT NULL,
	"would_bid" integer DEFAULT 0 NOT NULL,
	"pending" integer DEFAULT 0 NOT NULL,
	"rate_remaining" integer,
	"error_code" text,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "poll_runs_outcome_chk" CHECK ("poll_runs"."outcome" in ('ok', 'idle', 'throttled', 'error'))
);
--> statement-breakpoint
ALTER TABLE "project_client_info" ADD CONSTRAINT "project_client_info_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_evaluations" ADD CONSTRAINT "project_evaluations_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_evaluations" ADD CONSTRAINT "project_evaluations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poll_runs" ADD CONSTRAINT "poll_runs_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_freelancer_id_uq" ON "projects" USING btree ("freelancer_project_id");--> statement-breakpoint
CREATE INDEX "projects_posted_idx" ON "projects" USING btree ("posted_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "projects_skill_ids_gin" ON "projects" USING gin ("skill_ids");--> statement-breakpoint
CREATE INDEX "projects_first_seen_idx" ON "projects" USING btree ("first_seen_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_evaluations_account_project_uq" ON "project_evaluations" USING btree ("account_id","project_id");--> statement-breakpoint
CREATE INDEX "project_evaluations_account_created_idx" ON "project_evaluations" USING btree ("account_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "project_evaluations_pending_idx" ON "project_evaluations" USING btree ("project_id") WHERE "project_evaluations"."decision" = 'pending';--> statement-breakpoint
CREATE INDEX "project_evaluations_reconcile_idx" ON "project_evaluations" USING btree ("scheduled_for") WHERE "project_evaluations"."decision" = 'would_bid' and "project_evaluations"."bid_state" in ('none', 'scheduled');--> statement-breakpoint
CREATE INDEX "poll_runs_started_idx" ON "poll_runs" USING btree ("started_at" DESC NULLS LAST);