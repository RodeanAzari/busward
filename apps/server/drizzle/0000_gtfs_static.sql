CREATE TABLE "calendar" (
	"feed_version_id" integer NOT NULL,
	"service_id" text NOT NULL,
	"monday" boolean NOT NULL,
	"tuesday" boolean NOT NULL,
	"wednesday" boolean NOT NULL,
	"thursday" boolean NOT NULL,
	"friday" boolean NOT NULL,
	"saturday" boolean NOT NULL,
	"sunday" boolean NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	CONSTRAINT "calendar_feed_version_id_service_id_pk" PRIMARY KEY("feed_version_id","service_id")
);
--> statement-breakpoint
CREATE TABLE "calendar_dates" (
	"feed_version_id" integer NOT NULL,
	"service_id" text NOT NULL,
	"date" date NOT NULL,
	"exception_type" smallint NOT NULL,
	CONSTRAINT "calendar_dates_feed_version_id_service_id_date_pk" PRIMARY KEY("feed_version_id","service_id","date"),
	CONSTRAINT "calendar_dates_exception_type" CHECK ("calendar_dates"."exception_type" in (1, 2))
);
--> statement-breakpoint
CREATE TABLE "feed_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"sha256" text NOT NULL,
	"feed_version" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"loaded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "feed_versions_sha256_unique" UNIQUE("sha256")
);
--> statement-breakpoint
CREATE TABLE "routes" (
	"feed_version_id" integer NOT NULL,
	"route_id" text NOT NULL,
	"short_name" text NOT NULL,
	"long_name" text NOT NULL,
	"route_type" smallint NOT NULL,
	"color" text,
	CONSTRAINT "routes_feed_version_id_route_id_pk" PRIMARY KEY("feed_version_id","route_id")
);
--> statement-breakpoint
CREATE TABLE "stop_times" (
	"feed_version_id" integer NOT NULL,
	"trip_id" text NOT NULL,
	"stop_sequence" integer NOT NULL,
	"stop_id" text NOT NULL,
	"arrival_secs" integer NOT NULL,
	"departure_secs" integer NOT NULL,
	"pickup_type" smallint NOT NULL,
	"drop_off_type" smallint NOT NULL,
	CONSTRAINT "stop_times_feed_version_id_trip_id_stop_sequence_pk" PRIMARY KEY("feed_version_id","trip_id","stop_sequence")
);
--> statement-breakpoint
CREATE TABLE "stops" (
	"feed_version_id" integer NOT NULL,
	"stop_id" text NOT NULL,
	"code" text,
	"name" text NOT NULL,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"location_type" smallint NOT NULL,
	"parent_station" text,
	CONSTRAINT "stops_feed_version_id_stop_id_pk" PRIMARY KEY("feed_version_id","stop_id")
);
--> statement-breakpoint
CREATE TABLE "trips" (
	"feed_version_id" integer NOT NULL,
	"trip_id" text NOT NULL,
	"route_id" text NOT NULL,
	"service_id" text NOT NULL,
	"headsign" text,
	"direction_id" smallint,
	"block_id" text,
	"shape_id" text,
	CONSTRAINT "trips_feed_version_id_trip_id_pk" PRIMARY KEY("feed_version_id","trip_id"),
	CONSTRAINT "trips_direction_id" CHECK ("trips"."direction_id" in (0, 1))
);
--> statement-breakpoint
ALTER TABLE "calendar" ADD CONSTRAINT "calendar_feed_version_id_feed_versions_id_fk" FOREIGN KEY ("feed_version_id") REFERENCES "public"."feed_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_dates" ADD CONSTRAINT "calendar_dates_feed_version_id_feed_versions_id_fk" FOREIGN KEY ("feed_version_id") REFERENCES "public"."feed_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_feed_version_id_feed_versions_id_fk" FOREIGN KEY ("feed_version_id") REFERENCES "public"."feed_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stop_times" ADD CONSTRAINT "stop_times_feed_version_id_feed_versions_id_fk" FOREIGN KEY ("feed_version_id") REFERENCES "public"."feed_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stops" ADD CONSTRAINT "stops_feed_version_id_feed_versions_id_fk" FOREIGN KEY ("feed_version_id") REFERENCES "public"."feed_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips" ADD CONSTRAINT "trips_feed_version_id_feed_versions_id_fk" FOREIGN KEY ("feed_version_id") REFERENCES "public"."feed_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stop_times_stop_departure" ON "stop_times" USING btree ("feed_version_id","stop_id","departure_secs");