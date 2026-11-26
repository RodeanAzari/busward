CREATE TABLE "commute_plans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"device_id" uuid NOT NULL,
	"service_date" date NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"state" text NOT NULL,
	"target_at" timestamp with time zone NOT NULL,
	"leave_at" timestamp with time zone,
	"plan" jsonb NOT NULL,
	"feed_version_id" integer NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "commute_plans_slot" UNIQUE("device_id","service_date","kind","item_id"),
	CONSTRAINT "commute_plans_kind" CHECK ("commute_plans"."kind" in ('outbound', 'return')),
	CONSTRAINT "commute_plans_state" CHECK (state in ('PLANNED', 'MONITORING', 'HEADS_UP_SENT', 'LEAVE_SENT', 'DONE', 'REPLANNED', 'SKIPPED', 'NO_ROUTE', 'EXPIRED'))
);
--> statement-breakpoint
ALTER TABLE "feedback" ALTER COLUMN "plan_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "commute_plans" ADD CONSTRAINT "commute_plans_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commute_plans" ADD CONSTRAINT "commute_plans_item_id_schedule_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."schedule_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commute_plans" ADD CONSTRAINT "commute_plans_feed_version_id_feed_versions_id_fk" FOREIGN KEY ("feed_version_id") REFERENCES "public"."feed_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commute_plans_leave" ON "commute_plans" USING btree ("leave_at");--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_plan_id_commute_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."commute_plans"("id") ON DELETE set null ON UPDATE no action;