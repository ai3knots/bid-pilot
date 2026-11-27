CREATE TABLE "scoped_price_rules" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "scoped_price_rules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"scope" text NOT NULL,
	"skill_id" bigint,
	"category_id" bigint,
	"label" text NOT NULL,
	"project_type" text NOT NULL,
	"currency_code" text NOT NULL,
	"budget_min" numeric(14, 2) NOT NULL,
	"budget_max" numeric(14, 2) NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scoped_price_rules_scope_chk" CHECK (("scoped_price_rules"."scope" = 'skill' and "scoped_price_rules"."skill_id" is not null and "scoped_price_rules"."category_id" is null) or ("scoped_price_rules"."scope" = 'category' and "scoped_price_rules"."category_id" is not null and "scoped_price_rules"."skill_id" is null)),
	CONSTRAINT "scoped_price_rules_type_chk" CHECK ("scoped_price_rules"."project_type" in ('fixed', 'hourly')),
	CONSTRAINT "scoped_price_rules_code_chk" CHECK ("scoped_price_rules"."currency_code" ~ '^[A-Z]{3}$'),
	CONSTRAINT "scoped_price_rules_range_chk" CHECK ("scoped_price_rules"."budget_min" >= 0 and "scoped_price_rules"."budget_min" <= "scoped_price_rules"."budget_max" and "scoped_price_rules"."price" > 0)
);
--> statement-breakpoint
ALTER TABLE "scoped_price_rules" ADD CONSTRAINT "scoped_price_rules_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "scoped_price_rules_skill_uq" ON "scoped_price_rules" USING btree ("account_id","skill_id","project_type","currency_code","budget_min","budget_max") WHERE "scoped_price_rules"."scope" = 'skill';--> statement-breakpoint
CREATE UNIQUE INDEX "scoped_price_rules_category_uq" ON "scoped_price_rules" USING btree ("account_id","category_id","project_type","currency_code","budget_min","budget_max") WHERE "scoped_price_rules"."scope" = 'category';--> statement-breakpoint
CREATE INDEX "scoped_price_rules_account_idx" ON "scoped_price_rules" USING btree ("account_id","scope");