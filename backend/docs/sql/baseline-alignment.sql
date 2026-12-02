-- D9 §11: align EXISTING databases to the new baseline migration chain.
-- Apply ONCE per existing DB (TEST 5433 agent_task_test, and any dev DB)
-- BEFORE running `migration:run` with the baseline chain, otherwise the
-- baseline would try to CREATE existing tables.
--
-- NOT needed for PROD: PROD is bootstrapped empty and runs the baseline naturally.
--
-- After applying, `SELECT * FROM migrations` should show exactly one row:
--   1000000000000 | BaselineFullSchema1000000000000

INSERT INTO migrations (timestamp, name)
VALUES (1000000000000, 'BaselineFullSchema1000000000000')
ON CONFLICT DO NOTHING;
