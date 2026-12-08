-- Migrations run in a transaction, so these cannot be CONCURRENTLY. On a large
-- jobs table, create them CONCURRENTLY by hand before deploying; IF NOT EXISTS
-- then makes this a no-op instead of a write-blocking build.
CREATE INDEX IF NOT EXISTS "idx_jobs_payer_timestart" ON "jobs" USING btree ("payer","time_start" desc);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_jobs_project_timestart" ON "jobs" USING btree ("project","time_start" desc);
