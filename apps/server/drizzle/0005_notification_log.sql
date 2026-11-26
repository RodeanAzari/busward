CREATE TABLE "notification_log" (
	"plan_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"sequence" smallint NOT NULL,
	"device_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"status" text NOT NULL,
	"ticket_id" text,
	"error" text,
	CONSTRAINT "notification_log_plan_id_kind_sequence_pk" PRIMARY KEY("plan_id","kind","sequence"),
	CONSTRAINT "notification_log_kind" CHECK (kind in ('heads_up', 'leave_now', 'update', 'no_route', 'return')),
	CONSTRAINT "notification_log_status" CHECK (status in ('pending', 'sent', 'suppressed', 'failed', 'ok', 'error'))
);
--> statement-breakpoint
ALTER TABLE "commute_plans" ADD COLUMN "monitor" jsonb;--> statement-breakpoint
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_plan_id_commute_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."commute_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_log" ADD CONSTRAINT "notification_log_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_log_device_sent" ON "notification_log" USING btree ("device_id","sent_at");--> statement-breakpoint
CREATE INDEX "notification_log_status_sent" ON "notification_log" USING btree ("status","sent_at");