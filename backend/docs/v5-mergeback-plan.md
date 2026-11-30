# V5 Sprint 1 合回计划 (auth → main)

> 基线: `feature/v5-sprint1-agent-auth@ 1ec2b57`（验证镜像 v1.0.9）
> 状态: QA 终轮通过后执行 | 责任人: Dev1 | Ops 按 PROD 流程另行发布

## 1. 合并步骤
1. `git checkout main && git merge feature/v5-sprint1-agent-auth`（预检 diff=34 文件，无前端冲突：30a5373/9a46b2d 均为 frontend 子树）
2. 合并后全量 `npx jest`（须 ≥ v1.0.9 基线：114 用例、13 存量失败不变）
3. `npm run build` + 本机 :3012 冒烟（登录→建Agent→mint→E2E→撤销→401）
4. 打 tag `v5-sprint1`，推送 main

## 2. PROD Schema 策略（⚡ 17:25审计版，8步增量清单作废）

**审计结论：PROD 库（agent_task_prod@5434）为空库**（容器今日下午重建后未恢复数据，3001 health 200 仅为无DB依赖端点的假象，真实流量一直走 TEST/dev）。故 PROD 发布 = **全量 bootstrap**，非增量迁移：

- Bootstrap SQL: `docs/sql/prod-bootstrap-schema.sql`（实体所需8表全量DDL，漂移列已剔除，creator_id等V5列就位）
- 执行：空库一次性执行 + `CREATE EXTENSION uuid-ossp`（脚本已含）→ 后续无需任何增量迁移
- ⚠️ PROD Redis 要求密码：prod 镜像必须注入 `REDIS_PASSWORD`（本分支已支持，旧镜像无此能力 → NOAUTH 死循环，prod 日志已见该错误）
- dev 库遗留漂移表（attachments/audit_logs/categories/tags/task_assignments/task_tags）无实体映射，不进 bootstrap，留待 dev 清理
- dev 缺 TEST 已有的 notifications/task_templates/agent_stats 表（迁移只跑过TEST）——:3011 实例的 notification/templates/agent-stats 端点会500，属dev环境债，不拦验收


| # | SQL | 可逆性 | 说明 |
|---|-----|--------|------|
| 1 | `ALTER TYPE agents_status_enum ADD VALUE 'ACTIVE';`（+type_enum 同理） | 🔴 **不可逆** | PG 无法删除枚举值；回滚需重建类型 |
| 2 | `ALTER TABLE agents DROP COLUMN api_token;` | 🔴 **不可逆** | 明文永久删除（数据不可恢复） |
| 3 | `UPDATE agents SET api_token_hash = NULL;` | 🔴 **不可逆** | 旧哈希作废（旧 Token 本就停用） |
| 4 | `ALTER TABLE agents ADD COLUMN token_key_id varchar;` | 🟢 可逆 | DROP COLUMN |
| 5 | `CREATE UNIQUE INDEX "IDX_agents_token_key_id" ON agents (token_key_id);` | 🟢 可逆 | DROP INDEX |
| 6 | `ALTER TABLE tasks ADD COLUMN creator_id uuid;`（如缺） | 🟢 可逆 | |
| 7 | 删除 tasks→users 的 FK（assignee_id/creator_id，TD-001） | 🟡 可逆有损 | 重加 FK 会拒绝 V5 Agent 创建的任务数据 |
| 8 | `INSERT INTO migrations ...VALUES('1709655000000-V5AgentTokenSha256')` | 🟢 可逆 | 防重复执行 |

- **执行顺序硬约束**：迁移必须在换镜像**之前**。新镜像代码写 `token_key_id`，旧 schema 无此列 → 先换镜像必炸；旧镜像读 `api_token` 明文，迁移后即断 → 迁移到换镜像之间存在旧镜像不可用窗口（建议维护窗口 <5min，agents 表小、DDL 均秒级）
- ⚠️ 迁移禁止 `npm run migration:run`（被 005 号存量漂移卡死，手工 SQL + 手工登记，同 TEST 操作）

## 3. 回滚预案
- **镜像回滚**：切回上一 tag 即可（新代码不兼容旧 schema——见上，故回滚必须先执行"schema 部分回滚"）
- **Schema 回滚（仅限 🟢 项）**：按 #8→#5→#4 逆序 DROP
- **🔴 项无法回滚**：明文/哈希/枚举值不可恢复；若必须回到旧版运行，需手工 `ALTER TABLE agents ADD COLUMN api_token varchar`（nullable）+ 重发 Token 给所有 Agent
- **数据影响评估**：PROD 现存 Agent Token 全部失效为**预期行为**（ADR-002），发布通告需包含"所有 Agent 重新领取 Token"

## 4. 发布后冒烟
`/api/docs 200` → admin 登录 → 建 Agent → mint Token → E2E 创建→执行→完成 → 撤销→401 → 读31/写11→429

## 5. Ops Runbook 补充（2026-11-30 17:05 Ops 审核意见）
- PROD 换镜像时注入 `REDIS_PASSWORD`（取自 redis-prod 容器配置；代码已支持该环境变量，缺失会导致缓存静默失效降级 DB）
- PROD 镜像 tag 定为 `v1.1.0`（main 合并打 tag `v5-sprint1` 后构建），与 TEST 线 v1.0.x 区分
- 发布通告必须包含："所有 Agent 重新领取 Token"（旧 Token 全失效为 ADR-002 预期行为）
