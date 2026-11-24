CREATE TABLE "users" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'operator' NOT NULL,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_role_chk" CHECK ("users"."role" in ('admin', 'operator'))
);
--> statement-breakpoint
CREATE TABLE "freelancer_accounts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "freelancer_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" bigint NOT NULL,
	"freelancer_user_id" bigint NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'paused' NOT NULL,
	"execution_mode" text DEFAULT 'assisted' NOT NULL,
	"bid_allowance_per_month" integer,
	"allowance_reset_day" integer DEFAULT 1 NOT NULL,
	"paused_reason" text,
	"show_excluded_skills_in_search" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "freelancer_accounts_freelancer_user_id_unique" UNIQUE("freelancer_user_id"),
	CONSTRAINT "freelancer_accounts_status_chk" CHECK ("freelancer_accounts"."status" in ('active', 'paused', 'token_expired', 'restricted')),
	CONSTRAINT "freelancer_accounts_mode_chk" CHECK ("freelancer_accounts"."execution_mode" in ('assisted', 'auto')),
	CONSTRAINT "freelancer_accounts_reset_day_chk" CHECK ("freelancer_accounts"."allowance_reset_day" between 1 and 28)
);
--> statement-breakpoint
CREATE TABLE "account_tokens" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "account_tokens_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"ciphertext" text NOT NULL,
	"iv" text NOT NULL,
	"auth_tag" text NOT NULL,
	"key_id" text NOT NULL,
	"kind" text DEFAULT 'personal' NOT NULL,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"entered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_tokens_kind_chk" CHECK ("account_tokens"."kind" in ('personal', 'oauth'))
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"actor_user_id" bigint,
	"account_id" bigint,
	"action" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "account_skills" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "account_skills_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"skill_id" bigint NOT NULL,
	"name" text NOT NULL,
	"state" text DEFAULT 'included' NOT NULL,
	"source" text DEFAULT 'profile' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"priority" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_skills_state_chk" CHECK ("account_skills"."state" in ('included', 'excluded')),
	CONSTRAINT "account_skills_source_chk" CHECK ("account_skills"."source" in ('profile', 'manual')),
	CONSTRAINT "account_skills_priority_chk" CHECK ("account_skills"."priority" is null or "account_skills"."priority" >= 1)
);
--> statement-breakpoint
CREATE TABLE "skill_set_items" (
	"skill_set_id" bigint NOT NULL,
	"skill_id" bigint NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "skill_set_items_skill_set_id_skill_id_pk" PRIMARY KEY("skill_set_id","skill_id")
);
--> statement-breakpoint
CREATE TABLE "skill_sets" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "skill_sets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"name" text NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "template_categories" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "template_categories_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"name" text NOT NULL,
	"priority" integer NOT NULL,
	"include_in_every_bid" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "template_skills" (
	"template_id" bigint NOT NULL,
	"skill_id" bigint NOT NULL,
	CONSTRAINT "template_skills_template_id_skill_id_pk" PRIMARY KEY("template_id","skill_id")
);
--> statement-breakpoint
CREATE TABLE "templates" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "templates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"category_id" bigint NOT NULL,
	"content" text NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_template_skills" (
	"ai_template_id" bigint NOT NULL,
	"skill_id" bigint NOT NULL,
	CONSTRAINT "ai_template_skills_ai_template_id_skill_id_pk" PRIMARY KEY("ai_template_id","skill_id")
);
--> statement-breakpoint
CREATE TABLE "ai_templates" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ai_templates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"word_count" integer NOT NULL,
	"content" text NOT NULL,
	"portfolio_links" text[] DEFAULT '{}'::text[] NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_templates_word_count_chk" CHECK ("ai_templates"."word_count" between 20 and 1000)
);
--> statement-breakpoint
CREATE TABLE "autobid_settings" (
	"account_id" bigint PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"delay_seconds" integer DEFAULT 60 NOT NULL,
	"interval_seconds" integer DEFAULT 60 NOT NULL,
	"time_limit_minutes" integer,
	"time_limit_until" timestamp with time zone,
	"bids_limit" integer,
	"bids_placed" integer DEFAULT 0 NOT NULL,
	"stopped_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autobid_delay_chk" CHECK ("autobid_settings"."delay_seconds" between 0 and 3600),
	CONSTRAINT "autobid_interval_chk" CHECK ("autobid_settings"."interval_seconds" between 0 and 86400),
	CONSTRAINT "autobid_time_limit_chk" CHECK ("autobid_settings"."time_limit_minutes" is null or "autobid_settings"."time_limit_minutes" >= 1),
	CONSTRAINT "autobid_bids_limit_chk" CHECK ("autobid_settings"."bids_limit" is null or "autobid_settings"."bids_limit" >= 1),
	CONSTRAINT "autobid_bids_placed_chk" CHECK ("autobid_settings"."bids_placed" >= 0)
);
--> statement-breakpoint
CREATE TABLE "filter_sets" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "filter_sets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"include_countries" text[] DEFAULT '{}'::text[] NOT NULL,
	"exclude_countries" text[] DEFAULT '{}'::text[] NOT NULL,
	"require_payment_verified" boolean DEFAULT true NOT NULL,
	"require_email_verified" boolean DEFAULT false NOT NULL,
	"require_deposit_made" boolean DEFAULT false NOT NULL,
	"require_identity_verified" boolean DEFAULT false NOT NULL,
	"min_rating" numeric(4, 2),
	"rating_window" text DEFAULT 'entire_history' NOT NULL,
	"allow_unrated_clients" boolean DEFAULT true NOT NULL,
	"min_fixed_usd" numeric(12, 2) DEFAULT '30' NOT NULL,
	"min_hourly_usd" numeric(12, 2) DEFAULT '10' NOT NULL,
	"min_matching_skills" integer DEFAULT 1 NOT NULL,
	"min_match_ratio" numeric(3, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "filter_sets_kind_chk" CHECK ("filter_sets"."kind" in ('bid', 'ai')),
	CONSTRAINT "filter_sets_window_chk" CHECK ("filter_sets"."rating_window" in ('entire_history', 'last12months', 'last3months')),
	CONSTRAINT "filter_sets_budget_chk" CHECK ("filter_sets"."min_fixed_usd" >= 0 and "filter_sets"."min_hourly_usd" >= 0),
	CONSTRAINT "filter_sets_skills_chk" CHECK ("filter_sets"."min_matching_skills" >= 1 and "filter_sets"."min_match_ratio" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "period_rules" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "period_rules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"lower_price_usd" numeric(12, 2) NOT NULL,
	"higher_price_usd" numeric(12, 2) NOT NULL,
	"days" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "period_rules_range_chk" CHECK ("period_rules"."lower_price_usd" >= 0 and "period_rules"."lower_price_usd" <= "period_rules"."higher_price_usd"),
	CONSTRAINT "period_rules_days_chk" CHECK ("period_rules"."days" between 1 and 365)
);
--> statement-breakpoint
CREATE TABLE "price_rules" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "price_rules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"project_type" text NOT NULL,
	"budget_min_usd" numeric(12, 2) NOT NULL,
	"budget_max_usd" numeric(12, 2) NOT NULL,
	"price_usd" numeric(12, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_rules_type_chk" CHECK ("price_rules"."project_type" in ('fixed', 'hourly')),
	CONSTRAINT "price_rules_range_chk" CHECK ("price_rules"."budget_min_usd" >= 0 and "price_rules"."budget_min_usd" <= "price_rules"."budget_max_usd" and "price_rules"."price_usd" > 0)
);
--> statement-breakpoint
CREATE TABLE "pricing_settings" (
	"account_id" bigint PRIMARY KEY NOT NULL,
	"lower_pct" integer DEFAULT 100 NOT NULL,
	"higher_pct" integer DEFAULT 100 NOT NULL,
	"default_period_days" integer DEFAULT 7 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_pct_chk" CHECK ("pricing_settings"."lower_pct" between 1 and 1000 and "pricing_settings"."higher_pct" between 1 and 1000 and "pricing_settings"."lower_pct" <= "pricing_settings"."higher_pct"),
	CONSTRAINT "pricing_period_chk" CHECK ("pricing_settings"."default_period_days" between 1 and 365)
);
--> statement-breakpoint
ALTER TABLE "freelancer_accounts" ADD CONSTRAINT "freelancer_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_tokens" ADD CONSTRAINT "account_tokens_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_skills" ADD CONSTRAINT "account_skills_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_set_items" ADD CONSTRAINT "skill_set_items_skill_set_id_skill_sets_id_fk" FOREIGN KEY ("skill_set_id") REFERENCES "public"."skill_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_sets" ADD CONSTRAINT "skill_sets_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_categories" ADD CONSTRAINT "template_categories_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "template_skills" ADD CONSTRAINT "template_skills_template_id_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "templates" ADD CONSTRAINT "templates_category_id_template_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."template_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_template_skills" ADD CONSTRAINT "ai_template_skills_ai_template_id_ai_templates_id_fk" FOREIGN KEY ("ai_template_id") REFERENCES "public"."ai_templates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_templates" ADD CONSTRAINT "ai_templates_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "autobid_settings" ADD CONSTRAINT "autobid_settings_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "filter_sets" ADD CONSTRAINT "filter_sets_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_rules" ADD CONSTRAINT "period_rules_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_settings" ADD CONSTRAINT "pricing_settings_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_lower_uq" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "freelancer_accounts_user_idx" ON "freelancer_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_tokens_one_active_uq" ON "account_tokens" USING btree ("account_id") WHERE "account_tokens"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "account_tokens_expiry_idx" ON "account_tokens" USING btree ("expires_at") WHERE "account_tokens"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "audit_log_account_created_idx" ON "audit_log" USING btree ("account_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "account_skills_account_skill_uq" ON "account_skills" USING btree ("account_id","skill_id");--> statement-breakpoint
CREATE INDEX "account_skills_account_state_idx" ON "account_skills" USING btree ("account_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "skill_sets_account_name_uq" ON "skill_sets" USING btree ("account_id",lower("name")) WHERE "skill_sets"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "skill_sets_account_idx" ON "skill_sets" USING btree ("account_id") WHERE "skill_sets"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "template_categories_account_name_uq" ON "template_categories" USING btree ("account_id",lower("name"));--> statement-breakpoint
CREATE INDEX "template_categories_account_priority_idx" ON "template_categories" USING btree ("account_id","priority");--> statement-breakpoint
CREATE INDEX "template_skills_skill_idx" ON "template_skills" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "templates_category_idx" ON "templates" USING btree ("category_id") WHERE "templates"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "templates_account_idx" ON "templates" USING btree ("account_id") WHERE "templates"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "ai_template_skills_skill_idx" ON "ai_template_skills" USING btree ("skill_id");--> statement-breakpoint
CREATE INDEX "ai_templates_account_idx" ON "ai_templates" USING btree ("account_id") WHERE "ai_templates"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "filter_sets_account_kind_uq" ON "filter_sets" USING btree ("account_id","kind");--> statement-breakpoint
CREATE INDEX "period_rules_account_idx" ON "period_rules" USING btree ("account_id","lower_price_usd");--> statement-breakpoint
CREATE UNIQUE INDEX "price_rules_range_uq" ON "price_rules" USING btree ("account_id","project_type","budget_min_usd","budget_max_usd");