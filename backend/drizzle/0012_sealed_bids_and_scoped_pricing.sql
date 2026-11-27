CREATE TABLE "price_scope_rules" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "price_scope_rules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"scope" text NOT NULL,
	"skill_id" bigint,
	"category_id" bigint,
	"label" text NOT NULL,
	"lower_pct" integer NOT NULL,
	"higher_pct" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_scope_rules_scope_chk" CHECK (("price_scope_rules"."scope" = 'skill' and "price_scope_rules"."skill_id" is not null and "price_scope_rules"."category_id" is null) or ("price_scope_rules"."scope" = 'category' and "price_scope_rules"."category_id" is not null and "price_scope_rules"."skill_id" is null)),
	CONSTRAINT "price_scope_rules_pct_chk" CHECK ("price_scope_rules"."lower_pct" between 1 and 1000 and "price_scope_rules"."higher_pct" between 1 and 1000 and "price_scope_rules"."lower_pct" <= "price_scope_rules"."higher_pct")
);
--> statement-breakpoint
CREATE TABLE "skill_categories" (
	"skill_id" bigint PRIMARY KEY NOT NULL,
	"category_id" bigint NOT NULL,
	"category_name" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bid_settings" (
	"account_id" bigint PRIMARY KEY NOT NULL,
	"sealed_bids" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "price_scope_rules" ADD CONSTRAINT "price_scope_rules_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bid_settings" ADD CONSTRAINT "bid_settings_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_scope_rules_skill_uq" ON "price_scope_rules" USING btree ("account_id","skill_id") WHERE "price_scope_rules"."scope" = 'skill';--> statement-breakpoint
CREATE UNIQUE INDEX "price_scope_rules_category_uq" ON "price_scope_rules" USING btree ("account_id","category_id") WHERE "price_scope_rules"."scope" = 'category';--> statement-breakpoint
CREATE INDEX "skill_categories_category_idx" ON "skill_categories" USING btree ("category_id");