ALTER TABLE "jobs" ADD COLUMN "failure_cause" varchar(200);--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "failure_kind" varchar(16);