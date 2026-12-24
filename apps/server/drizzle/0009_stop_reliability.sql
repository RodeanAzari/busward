CREATE TABLE "stop_reliability" (
	"route_id" text NOT NULL,
	"direction_id" smallint NOT NULL,
	"stop_id" text NOT NULL,
	"hour" smallint NOT NULL,
	"late_share" double precision NOT NULL,
	"weekdays" smallint NOT NULL,
	"p80_late_secs" integer NOT NULL,
	CONSTRAINT "stop_reliability_route_id_direction_id_stop_id_hour_pk" PRIMARY KEY("route_id","direction_id","stop_id","hour"),
	CONSTRAINT "stop_reliability_late_share" CHECK ("stop_reliability"."late_share" between 0 and 1)
);
