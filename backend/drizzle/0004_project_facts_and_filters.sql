ALTER TABLE "filter_sets" ADD COLUMN "exclude_languages" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "filter_sets" ADD COLUMN "exclude_currencies" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "filter_sets" ADD COLUMN "excluded_keywords" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "filter_sets" ADD COLUMN "inherit_fields" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "project_client_info" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "seo_url" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "language" text;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "project_type" text;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "project_summary" text;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "project_skills" jsonb;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "client_country" text;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "client_rating" numeric(4, 2);--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "sealed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "audit_log_actor_created_idx" ON "audit_log" USING btree ("actor_user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "projects_seo_url_idx" ON "projects" USING btree ("seo_url");