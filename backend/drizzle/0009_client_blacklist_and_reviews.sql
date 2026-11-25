ALTER TABLE "filter_sets" ADD COLUMN "blocked_client_usernames" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "filter_sets" ADD COLUMN "min_client_reviews" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "filter_sets" ADD CONSTRAINT "filter_sets_min_reviews_chk" CHECK ("min_client_reviews" >= 0);--> statement-breakpoint
ALTER TABLE "project_client_info" ADD COLUMN "username" text;