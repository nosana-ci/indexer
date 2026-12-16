-- Adding a nullable column rewrites nothing, but it waits for every running query on jobs, and all
-- of jobs queues behind that wait; give up instead, and the next start tries again.
SET LOCAL lock_timeout = '5s';--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "failure_cause" varchar(200);--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "failure_kind" varchar(16);