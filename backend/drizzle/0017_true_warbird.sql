ALTER TABLE "bids" ADD COLUMN "withdrawn_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "price_source" text;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "skill_id" bigint;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "skill_name" text;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "ai_fallback" text;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_price_source_chk" CHECK ("bids"."price_source" is null or "bids"."price_source" in ('skill_rule', 'category_rule', 'currency_rule', 'fixed_rule', 'formula', 'manual'));