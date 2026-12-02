-- D9 §11: align EXISTING databases to the new baseline migration chain.
-- Apply ONCE per existing DB (TEST 5433 agent_task_test, and any dev DB)
-- BEFORE running `migration:run` with the baseline chain, otherwise the
-- baseline would try to CREATE existing tables.
--
-- PROD (D9 Step 4 window): PROD is an EXISTING v1.0.6 database, so alignment IS
-- required there too — apply this file (idempotent) during the deployment window
-- BEFORE `migration:run`. (Original "bootstrapped empty" note was stale: PROD DB
-- predates the baseline chain.)
--
-- After applying, `SELECT * FROM migrations` should show exactly one row:
--   1000000000000 | BaselineFullSchema1000000000000

-- NOTE (ops 2026-12-02, Step 3 finding): migrations table has NO unique
-- constraint on (timestamp, name), so ON CONFLICT DO NOTHING does NOT dedupe
-- here. Guarded INSERT below is re-apply safe.
INSERT INTO migrations (timestamp, name)
SELECT 1000000000000, 'BaselineFullSchema1000000000000'
WHERE NOT EXISTS (
  SELECT 1 FROM migrations
  WHERE timestamp = 1000000000000 AND name = 'BaselineFullSchema1000000000000'
);

-- Slot C (006b Step 2): idempotent permissions reference seed for existing DBs.
-- Mirrors the seed inside the baseline migration; safe because permissions.name
-- carries a UNIQUE constraint (ON CONFLICT (name) is a real conflict target).
INSERT INTO permissions (name, description, resource_type, action) VALUES
('task:create', '创建任务', 'task', 'create'),
('task:read', '查看任务', 'task', 'read'),
('task:update', '更新任务', 'task', 'update'),
('task:delete', '删除任务', 'task', 'delete'),
('user:create', '创建用户', 'user', 'create'),
('user:read', '查看用户', 'user', 'read'),
('user:update', '更新用户', 'user', 'update'),
('user:delete', '删除用户', 'user', 'delete'),
('permission:manage', '管理权限', 'permission', 'manage'),
('notification:push', '推送通知', 'notification', 'push')
ON CONFLICT (name) DO NOTHING;
