CREATE TABLE "shapes" (
	"feed_version_id" integer NOT NULL,
	"shape_id" text NOT NULL,
	"lats" double precision[] NOT NULL,
	"lons" double precision[] NOT NULL,
	CONSTRAINT "shapes_feed_version_id_shape_id_pk" PRIMARY KEY("feed_version_id","shape_id"),
	CONSTRAINT "shapes_points" CHECK (cardinality("shapes"."lats") = cardinality("shapes"."lons") and cardinality("shapes"."lats") >= 2)
);
--> statement-breakpoint
ALTER TABLE "shapes" ADD CONSTRAINT "shapes_feed_version_id_feed_versions_id_fk" FOREIGN KEY ("feed_version_id") REFERENCES "public"."feed_versions"("id") ON DELETE cascade ON UPDATE no action;