CREATE TABLE "skips" (
	"device_id" uuid NOT NULL,
	"date" date NOT NULL,
	"item_id" uuid,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "skips_device_date_item" UNIQUE NULLS NOT DISTINCT("device_id","date","item_id")
);
--> statement-breakpoint
ALTER TABLE "skips" ADD CONSTRAINT "skips_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skips" ADD CONSTRAINT "skips_item_id_schedule_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."schedule_items"("id") ON DELETE cascade ON UPDATE no action;