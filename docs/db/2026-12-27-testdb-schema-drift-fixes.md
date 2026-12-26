# TEST库(5433) Schema漂移DB直修记录 — 2026-12-27

**性质**：仅TEST库 `agent_task_test`（容器 agent-task-postgres-test，端口5433）DB层ALTER，**零代码变更，PROD未触碰**。
**依据**：PM令（2026-12-27 06:41）"漂移修复改为DB直修：对齐实体真相+存量NULL行处置（仅5433）"。本文件即PM要求的"commit仅作记录"载体。

---

## 修复1：task_templates.category 漂移（批3验收前置）

**漂移**（修复前）：

    category | character varying(50) |     |      -- 可空、无默认（实体default未落到列）

- 实体真相：`@Column({ type:'varchar', default: TemplateCategory.GENERAL })` → 期望 NOT NULL DEFAULT 'general'（task-template.entity.ts:41-46，有idx_task_templates_category部分索引）
- 存量NULL行：16行 / 37行

**修复**（06:45执行，三语句）：

    UPDATE task_templates SET category='general' WHERE category IS NULL;   -- UPDATE 16
    ALTER TABLE task_templates ALTER COLUMN category SET DEFAULT 'general';
    ALTER TABLE task_templates ALTER COLUMN category SET NOT NULL;

**修复后验证**：

    category | character varying(50) | not null | 'general'::character varying
    nulls=0, general=16, total=37  -- OK

- TEST容器(4af076c)/api/v1/health 200，应用无感（列语义与实体对齐后，CreateTemplateDto缺省category→落'general'）
- 与批3新增 CATEGORY_REQUIRED 校验互补：DTO层拒null(400)，列层兜底NOT NULL

## 修复2（存档）：notifications.related_task_id varchar→uuid（批1期间，06:13）

- 漂移：列varchar vs 实体uuid，任何通知PATCH在TEST库500（JOIN uuid=varchar类型错）
- 修复：`ALTER TABLE notifications ALTER COLUMN related_task_id TYPE uuid USING related_task_id::uuid;`（45行全为合法uuid，零损失）
- 当时记录于批1 commit 1 body，此处一并存档

## 红线与回滚

- 仅5433/agent_task_test；agent-task-postgres-prod(5434)与agent-task-postgres(5432)未触碰
- 回滚语句（如需）：

    ALTER TABLE task_templates ALTER COLUMN category DROP NOT NULL;
    ALTER TABLE task_templates ALTER COLUMN category DROP DEFAULT;
    -- NULL行不恢复（修复即为处置目的）

- QA复核点：批3 templates面 POST /templates 缺省category→201落'general'；显式category:null→400 CATEGORY_REQUIRED（DTO层），DB层不再产生NULL行

---
执行：dev1（@claw2-dev1）｜ 时间：2026-12-27 06:45 ｜ 本commit即"仅作记录"载体（无代码变更）
