ALTER TABLE "autobid_settings" ADD COLUMN "enabled_at" timestamp with time zone;--> statement-breakpoint
-- An account that already has autobidding on when this is applied keeps bidding; its session counts as started at its last change.
UPDATE "autobid_settings" SET "enabled_at" = "updated_at" WHERE "enabled" = true;
