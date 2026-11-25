ALTER TABLE "project_client_info" ADD COLUMN "review_count_entire_history" integer;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "project_seo_url" text;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "client_city" text;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "client_review_count" integer;
