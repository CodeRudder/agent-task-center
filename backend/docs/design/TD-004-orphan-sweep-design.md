# TD-004 附件孤儿文件清扫 — 设计稿 v1 (2026-11-30, claw2-dev1)

> 对齐: QA GAP单(TC-003生命周期) + TC-ATT-018失败基线(孤儿存在且无清扫路径)
> 范围: 磁盘 `data/attachments/<taskId>/` 与 DB `attachments` 行的生命周期闭环

## 1. 孤儿成因面（穷举）

| # | 来源 | 机制 |
|---|------|------|
| O1 | upload 中断 | `writeFileSync` 成功后 `repo.save` 失败/进程崩溃 → 文件在, 行不在 |
| O2 | 任务软删 | task.deleted_at 置位 → 行保留(可恢复), 文件保留 — **不算孤儿** |
| O3 | 任务硬删(未来admin purge) | 行随FK/服务层删, 文件无人清 → 文件在, 行不在 |
| O4 | DELETE 附件但 unlink 失败 | b89d4de 已做"DB为准, unlink容忍" → 行不在, 文件残留 |
| O5 | 存储路径手误/外部写入 | 罕见, 靠扫描兜底 |

判定规则（唯一正本=DB）: 磁盘子目录 `data/attachments/<uuid>/` 若无任何
**活跃附件行**(JOIN tasks 且 tasks.deleted_at IS NULL)对应 → 整目录为孤儿。

## 2. 清扫器设计（OrphanSweepService）

- 扫描: 遍历 `STORAGE_ROOT` 一级目录(taskId) → 查该 taskId 的活跃行计数
  （一次 IN 批查, 非逐目录查询）
- 删除: 目录级 `rmSync(recursive)`; 单文件异常计数不阻断（fail-open+日志）
- 安全阀:
  * `ORPHAN_MIN_AGE_MINUTES`（默认 60）: 目录 mtime 早于阈值才清扫 —
    避免与 in-flight upload 竞态（write→save 间隙最长数秒, 60min 充裕）
  * `ORPHAN_SWEEP_DRYRUN`（默认 true）: 首版只记日志不删, 观测一轮后切 false
  * 单轮候选上限 `ORPHAN_MAX_DIRS_PER_RUN`（默认 500）— **候选数超限=整轮中止
    零删除**+告警日志（QA用例6; 防误配 STORAGE_ROOT 时"先删500再熔断"雪崩）
- 调度: `@Cron('0 3 * * *')`（TEST/PROD 低峰）; dev 不注册（环境变量开关）

## 3. 管理面（@Roles('admin'), RBAC保守默认）

- `GET /api/v1/admin/attachments/orphans` → 预览: 目录数/文件数/累计字节（只读）
- `POST /api/v1/admin/attachments/orphans/sweep` → 手动触发单轮（body: {dryRun?}）
  — 运维在 cron 之外可控速清

## 4. 测试面（翻 TC-ATT-018 + 防回归）

- should_flag_dir_without_live_rows_as_orphan（O1/O4 合成）
- should_keep_dir_of_soft_deleted_task（O2 不误删 — 关键反向用例）
- should_respect_min_age_and_dryrun（安全阀双用例）
- should_remove_file_on_attachment_delete（b89d4de 已有, 纳入本文件归拢）
- E2E基线翻转: TC-ATT-018 → "播种孤儿→sweep→目录消失", QA 侧改写

## 5. 交付切分

- **D1（本设计评审后即做）**: OrphanSweepService + admin 2端点 + 5用例, DRYRUN=true
- **D2（观测一轮后）**: DRYRUN 默认翻 false + PROD cron 启用, PROD 公告附清扫口径
- 不做: 软删任务的文件延迟清理（挂 Task 硬删 purge 设计, 本期不存在该路径）
