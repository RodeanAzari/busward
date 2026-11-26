CREATE TABLE "rt_observations" (
	"service_date" date NOT NULL,
	"trip_id" text NOT NULL,
	"stop_sequence" integer NOT NULL,
	"route_id" text NOT NULL,
	"direction_id" smallint,
	"stop_id" text NOT NULL,
	"scheduled_departure_secs" integer,
	"observed_departure_ts" timestamp with time zone,
	"delay_secs" integer,
	"was_canceled" boolean NOT NULL,
	"was_skipped" boolean NOT NULL,
	"feed_version_id" integer,
	CONSTRAINT "rt_observations_service_date_trip_id_stop_sequence_pk" PRIMARY KEY("service_date","trip_id","stop_sequence"),
	CONSTRAINT "rt_observations_direction_id" CHECK ("rt_observations"."direction_id" is null or "rt_observations"."direction_id" in (0, 1))
);
--> statement-breakpoint
ALTER TABLE "rt_observations" ADD CONSTRAINT "rt_observations_feed_version_id_feed_versions_id_fk" FOREIGN KEY ("feed_version_id") REFERENCES "public"."feed_versions"("id") ON DELETE set null ON UPDATE no action;