-- Migrations run in a transaction, so this cannot be CONCURRENTLY. On a large
-- daily_earnings table, create it CONCURRENTLY by hand before deploying; IF NOT
-- EXISTS then makes this a no-op instead of a write-blocking build.
CREATE INDEX IF NOT EXISTS "idx_daily_earnings_node_cover" ON "daily_earnings" USING btree ("node","date","market","total_earned_usd");
