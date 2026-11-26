-- Runs once, when the local volume is first created. Integration tests use this database and
-- wipe it on every run, so it is kept apart from the dev database.
CREATE DATABASE bustle_test OWNER bustle;
