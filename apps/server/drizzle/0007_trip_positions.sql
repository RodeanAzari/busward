CREATE TABLE "trip_positions" (
	"plan_id" uuid PRIMARY KEY NOT NULL,
	"device_id" uuid NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"accuracy_m" double precision NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "trip_positions" ADD CONSTRAINT "trip_positions_plan_id_commute_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."commute_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trip_positions" ADD CONSTRAINT "trip_positions_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;