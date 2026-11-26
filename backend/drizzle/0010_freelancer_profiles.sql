CREATE TABLE "freelancer_profiles" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "freelancer_profiles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"freelancer_profile_id" bigint NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"custom_description" text,
	"skills" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"skill_ids" bigint[] DEFAULT '{}'::bigint[] NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "freelancer_profiles_kind_chk" CHECK ("freelancer_profiles"."kind" in ('general', 'sub'))
);
--> statement-breakpoint
CREATE TABLE "profile_settings" (
	"account_id" bigint PRIMARY KEY NOT NULL,
	"ai_match_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "freelancer_profile_id" bigint;--> statement-breakpoint
ALTER TABLE "bids" ADD COLUMN "profile_name" text;--> statement-breakpoint
ALTER TABLE "freelancer_profiles" ADD CONSTRAINT "freelancer_profiles_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_settings" ADD CONSTRAINT "profile_settings_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "freelancer_profiles_account_profile_uq" ON "freelancer_profiles" USING btree ("account_id","kind","freelancer_profile_id");--> statement-breakpoint
CREATE INDEX "freelancer_profiles_account_idx" ON "freelancer_profiles" USING btree ("account_id");