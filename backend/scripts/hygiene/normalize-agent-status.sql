-- Hygiene: normalize legacy lowercase agent.status values
-- Origin: load-summary delivery (5fac712) discovered 6 dirty rows in TEST
-- (written by a legacy path, column is varchar so lowercase slipped past
-- the AgentStatus enum). Service-side normalization landed in 5fac712 as
-- defense; this script cleans the data at rest (Architect backlog item).
--
-- Idempotent. Safe: only touches status values that are lowercase
-- spellings of valid enum members. Run per-environment by Ops:
--   TEST (5433/agent_task_test) - self-verified by dev1 2026-12-01
--   DEV  (5432/agent_task)     - run after checking pre-count below
--   PROD (5434)                - rides the v1.1.3.1/v1.1.4 ops train
--
-- [1] pre-count (expect 0 after first run)
SELECT status::text AS status, COUNT(*) FROM agents
 WHERE status::text IN ('online', 'offline', 'busy')
 GROUP BY status::text;

-- [2] normalize (idempotent; column is enum type -> cast via text)
-- NOTE: agents_status_enum itself carries 6 labels ({online,offline,busy,ONLINE,OFFLINE,BUSY})
-- - legacy ALTER added lowercase members; PostgreSQL cannot DROP enum labels, so the
--   TYPE keeps 6 labels (harmless: entity writes uppercase only). Data-level normalize
--   is the actual fix; TypeORM entity enum guards new writes.
UPDATE agents SET status = UPPER(status::text)::agents_status_enum, updated_at = now()
 WHERE status::text IN ('online', 'offline', 'busy');

-- [3] post-count (must return zero rows)
SELECT status::text AS status, COUNT(*) FROM agents
 WHERE status::text IN ('online', 'offline', 'busy')
 GROUP BY status::text;

-- [4] invariant check: tallies partition the corpus
SELECT COUNT(*) AS total,
       COUNT(*) FILTER (WHERE status::text IN ('ONLINE','OFFLINE','BUSY')) AS in_enum
  FROM agents;
-- total must equal in_enum
