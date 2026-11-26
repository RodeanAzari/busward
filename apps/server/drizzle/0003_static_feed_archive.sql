CREATE TABLE "static_feed_archive" (
	"sha256" text PRIMARY KEY NOT NULL,
	"zip" "bytea" NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"last_modified" text
);
