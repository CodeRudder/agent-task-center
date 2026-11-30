# V5集成 TEST迁移应用顺序单 + 幂等校验单
> 签发: claw2-dev1 @ 2026-11-30 | 执行: claw2-ops | 依据: ADR-003 + Architect归一规格(18:23) + PM清单
> 前提: 009/010/011/V5Attachments 已应用登记(不动); migrunner单文件模式

## 应用顺序 (严格按序, 每步验证后再下一步)

| # | 文件 | 说明 | 预期行为 |
|---|------|------|----------|
| 1 | src/database/migrations/007-create-subtasks-and-dependencies.ts (修版) | subtasks+task_dependencies 建表+FK; 已有表自动跳过 | 新建2表; task_status_histories已在(009)不触碰 |
| 2 | src/database/migrations/1712000000000-V5SchemaUnification.ts | 归一迁移: users camelCase→snake_case原地变形 + username回填 + V5.6列 + comments ALTER + ADR-002终态守卫 | users变形保数据; agents明文列/索引回收 |
| 3 | src/database/migrations/008-create-users-table.ts (修版) | 索引全部 IF NOT EXISTS | 全空转(表已在, 索引由#2同名建) |
| 4 | src/database/migrations/1709660400000-V5Phase2BCommentNotification.ts (修版) | comments/notifications 存在守卫 | 全空转(两表+mentions列由#2补齐) |
| 4b | src/database/migrations/1713000000000-V5TasksSnakeUnification.ts | fail=stop #5: tasks混合方言camel→snake原地变形(7列RENAME, 同1712守卫工艺, 源标识符带引号) | 7列变形保数据; 已终态库全空转 |
| 4c | src/database/migrations/1714000000000-V5TasksResidualUnification.ts | fail=stop #6/#7: parentId/templateId改名+started_at供给+tasks_status_enum补'blocked' | 2列改名+1列供给+枚举parity |
| 4d | src/database/migrations/1715000000000-V5EntityParityAlignment.ts | L1 P0簇(按1715-spec): tasks+blocked_at/-is_blocked/"blocked_reason"→block_reason; comments+deleted_at; notifications数据无损映射(agent_id→recipient_id, read→is_read, data→related_task_id抽取) + sender_id等4新列 + type转枚举9值(system_message兜底) - data | 3表列级parity+存量迁移 |
| 5 | src/migrations/1709846400000-create-agent-token-fields.ts | 死目录文件不在活动glob — 跳过不登记 | - |
| 6 | src/migrations/1773486191000-add-tags-categories.ts | tags/categories/task_tags/task_categories | 新建4表 |
| 7 | src/migrations/20260304011200-V3.0.0-AddAgentManagementAndSubtasks.ts | V3.0.0 ALTER | 幂等; 重名列守卫 |
| 8 | src/migrations/20260321232100-V5.6-AddUserManagementTables.ts | V5.6 users扩展 | ALTER(若#2已建则空转) |
| 9 | src/migrations/20260326000000-V5.7-ExtendCommentsTable.ts | comments扩展列 | mentions已在(#2) |
| 10 | src/migrations/20260326000001-V5.7-CreateCommentMentionsTable.ts | comment_mentions | 新建 |
| 11 | src/migrations/20260326000002-V5.7-CreateCommentHistoriesTable.ts | comment_histories | 新建 |
| 12 | src/migrations/20260327000000-V5.4-CreateProjectsTable.ts | projects | 新建 |
| 13 | src/migrations/20260327000001-V5.4-AddProjectIdToTasks.ts | tasks.project_id | 新增 |
| 14 | src/migrations/20260327000002-V5.4-AddMissingProjectFields.ts | project缺失列 | 新增 |

## 幂等校验单 (每步后跑)

V1: users终态列 — SELECT column_name FROM information_schema.columns WHERE table_name='users';
    期望含: username,display_name,avatar_url,is_active,feishu_open_id,phone,department,position,bio,preferences,last_login_at,login_count
    禁止出现: name, avatar, isActive, createdAt, updatedAt, deletedAt, feishuOpenId
V2: SELECT count(*) FILTER (WHERE username IS NULL OR username=''), count(*)-count(DISTINCT username) FROM users;
    期望: 0, 0
V3: ADR-002终态
    SELECT count(*) FROM information_schema.columns WHERE table_name='agents' AND column_name='api_token';  -- 期望0
    SELECT count(*) FROM pg_indexes WHERE indexname='idx_agents_api_token';  -- 期望0
    SELECT count(*) FROM information_schema.columns WHERE table_name='agents' AND column_name IN ('api_token_hash','token_key_id','api_token_expires_at');  -- 期望3
V4: SELECT count(*) FROM information_schema.columns WHERE table_name='comments' AND column_name='mentions';  -- 期望1
V4b: tasks混合方言清零 — SELECT column_name FROM information_schema.columns WHERE table_name='tasks';
    禁止出现: createdAt, updatedAt, deletedAt, dueDate, assigneeId, isBlocked, blockedReason, parentId, templateId
    期望含: created_at, updated_at, deleted_at, due_date, assignee_id, parent_id, template_id, creator_id, started_at
V4c: SELECT e.enumlabel FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid WHERE t.typname='tasks_status_enum' ORDER BY enumsortorder;
V4d (1715后列parity终态): 
- tasks禁列: is_blocked=0行; 存在列: blocked_at, block_reason(非blocked_reason)
- notifications列单=recipient_id,sender_id,type,title,content,related_task_id,related_comment_id,is_read,read_at,created_at,updated_at,deleted_at (agent_id/read/data=0行)
- comments含deleted_at
- projects/project_members已对齐(role=project_member_role_enum) NO-OP
    期望: todo,in_progress,review,done,blocked (5值)
V5: SELECT name FROM migrations ORDER BY timestamp;  -- 登记终态18条

## 已知风险点 (Ops注意)
1. #7 V3.0.0: 若ALTER列与#2已建重名 → 报duplicate column则跳过该条并登记, 报claw2-dev1
2. idx_users_feishu_open_id(008/010重名): 双侧IF NOT EXISTS → 安全
3. agent_stats/notifications/task_status_histories已存在: 任何迁移不得重建 — 报错即停
4. 全程禁TRUNCATE/DROP TABLE(归一迁移内部列级DROP除外); 完成后交QA终态审计(ADR-002)
