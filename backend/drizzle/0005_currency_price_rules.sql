CREATE TABLE "currency_price_rules" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "currency_price_rules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"project_type" text NOT NULL,
	"currency_code" text NOT NULL,
	"budget_min" numeric(14, 2) NOT NULL,
	"budget_max" numeric(14, 2) NOT NULL,
	"price" numeric(14, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "currency_price_rules_type_chk" CHECK ("currency_price_rules"."project_type" in ('fixed', 'hourly')),
	CONSTRAINT "currency_price_rules_code_chk" CHECK ("currency_price_rules"."currency_code" ~ '^[A-Z]{3}$'),
	CONSTRAINT "currency_price_rules_range_chk" CHECK ("currency_price_rules"."budget_min" >= 0 and "currency_price_rules"."budget_min" <= "currency_price_rules"."budget_max" and "currency_price_rules"."price" > 0)
);
--> statement-breakpoint
ALTER TABLE "currency_price_rules" ADD CONSTRAINT "currency_price_rules_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "currency_price_rules_range_uq" ON "currency_price_rules" USING btree ("account_id","project_type","currency_code","budget_min","budget_max");