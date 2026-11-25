CREATE TABLE "autobid_schedules" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "autobid_schedules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" bigint NOT NULL,
	"days" smallint[] NOT NULL,
	"start_time" time NOT NULL,
	"timezone" text NOT NULL,
	"stop_after_hours" integer,
	"stop_after_bids" integer,
	"enabled" boolean DEFAULT true NOT NULL,
	"last_fired_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "autobid_schedules_days_chk" CHECK (cardinality("autobid_schedules"."days") between 1 and 7 and "autobid_schedules"."days" <@ array[0,1,2,3,4,5,6]::smallint[]),
	CONSTRAINT "autobid_schedules_hours_chk" CHECK ("autobid_schedules"."stop_after_hours" is null or "autobid_schedules"."stop_after_hours" between 1 and 168),
	CONSTRAINT "autobid_schedules_bids_chk" CHECK ("autobid_schedules"."stop_after_bids" is null or "autobid_schedules"."stop_after_bids" >= 1)
);
--> statement-breakpoint
ALTER TABLE "autobid_schedules" ADD CONSTRAINT "autobid_schedules_account_id_freelancer_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."freelancer_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "autobid_schedules_account_idx" ON "autobid_schedules" USING btree ("account_id");