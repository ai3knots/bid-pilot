ALTER TABLE "bids" ADD COLUMN "ai_template_id" bigint;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "ai_model" text;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "ai_input_tokens" integer;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "ai_output_tokens" integer;--> statement-breakpoint
ALTER TABLE "bids" ADD CONSTRAINT "bids_ai_template_id_ai_templates_id_fk" FOREIGN KEY ("ai_template_id") REFERENCES "public"."ai_templates"("id") ON DELETE set null ON UPDATE no action;