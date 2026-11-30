CREATE TABLE "account_standing" (
	"account_id" bigint PRIMARY KEY NOT NULL,
	"bids_remaining" integer,
	"bid_limit" integer,
	"membership" text,
	"limited_account" boolean,
	"sanctions" integer,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "vanished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "account_standing" ADD CONSTRAINT "account_standing_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;