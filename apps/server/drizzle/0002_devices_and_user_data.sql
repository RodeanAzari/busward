CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"secret_hash" text NOT NULL,
	"platform" text NOT NULL,
	"push_token" text,
	"app_version" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "devices_platform" CHECK ("devices"."platform" in ('ios', 'android'))
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY NOT NULL,
	"device_id" uuid,
	"plan_id" uuid NOT NULL,
	"verdict" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "feedback_device_plan" UNIQUE("device_id","plan_id"),
	CONSTRAINT "feedback_verdict" CHECK ("feedback"."verdict" in ('right', 'bus_late', 'bus_full', 'bus_never_came'))
);
--> statement-breakpoint
CREATE TABLE "places" (
	"device_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"stop_id" text NOT NULL,
	"walk_minutes" smallint NOT NULL,
	"label" text,
	CONSTRAINT "places_device_id_position_pk" PRIMARY KEY("device_id","position"),
	CONSTRAINT "places_device_stop" UNIQUE("device_id","stop_id")
);
--> statement-breakpoint
CREATE TABLE "schedule_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"device_id" uuid NOT NULL,
	"label" text NOT NULL,
	"building_code" text NOT NULL,
	"room" text,
	"weekdays" smallint[] NOT NULL,
	"start_secs" integer NOT NULL,
	"end_secs" integer NOT NULL,
	"first_date" date NOT NULL,
	"last_date" date NOT NULL,
	"interval_weeks" smallint DEFAULT 1 NOT NULL,
	"exdates" date[] NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "schedule_items_kind" CHECK ("schedule_items"."kind" in ('class', 'exam', 'custom'))
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"device_id" uuid PRIMARY KEY NOT NULL,
	"arrive_buffer_min" smallint DEFAULT 10 NOT NULL,
	"heads_up_min" smallint DEFAULT 10 NOT NULL,
	"home_gap_min" smallint DEFAULT 180 NOT NULL,
	"quiet_start_secs" integer,
	"quiet_end_secs" integer,
	"show_class_names" boolean DEFAULT false NOT NULL,
	"paused_until" date,
	CONSTRAINT "settings_quiet_hours" CHECK (("settings"."quiet_start_secs" is null) = ("settings"."quiet_end_secs" is null))
);
--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "places" ADD CONSTRAINT "places_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "schedule_items_device" ON "schedule_items" USING btree ("device_id");