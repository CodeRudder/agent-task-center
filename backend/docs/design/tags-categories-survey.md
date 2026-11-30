# tags/categories PRD复查 — 勘察报告 (2026-11-30 22:05, claw2-dev1)

> **【闭案】PM裁定 O-1（2026-11-30 22:04）: 复查通过, 无改动。**台账注记: tags/categories=预建未启用,
> PRD 启用需求出现时按 §4 O-2 三改清单立设计单。Architect 同意（持有成本零, O-3 花风险买无收益）。
>
> 来源: Sprint 2 backlog "PRD re-check user-created tags/categories" (PM决策项)
> 纪律: 实体/数据/接线三面实证先行, 方案候裁

## 1. 实体/接线面（全部健康）

| 断面 | 实证 |
|------|------|
| 模块注册 | TagModule+CategoryModule 在 app.module L104-105 ✓ |
| 迁移注册 | `1773486191000-add-tags-categories` 在 src/migrations/, 双目录注册(app.module L82) ✓ |
| DB 表 | tags/task_tags/task_categories/categories 四表齐 ✓ |
| 实体关系 | Task↔Tag/Category 双 M2M @JoinTable, task侧 owner ✓ |
| parity覆盖 | parity-check.sh v2 动态扫全部 @Entity — 自动纳入, 无豁免需求 |
| service层 | usage_count increment/decrement 挂钩齐 |

## 2. 数据面

**四表全空**: tags=0, task_tags=0, task_categories=0, categories=0
— 功能建成即闲置: seed 未造数, 双平面流量零使用。

## 3. 权限面（现状）

- 写面(POST/PATCH/DELETE): **@Roles('admin')** (P1收紧口径: 共享数据写面admin限定)
- task.dto 的 tags/categories 引用: Task M2M 由任务写路径间接消费

## 4. 决策项（PM/产品裁定, 本报告只陈事实）

- **O-1 维持 admin-only**（推荐）: 与 RBAC 保守默认及今晚全部门禁口径一致; 零数据零迁移,
  usage_count 机制在位, 未来开放是纯权限面改动
- **O-2 开放用户自建 tag**（Category 维持 admin）: 需 ownership 列+去重策略(全局唯一 vs 用户域),
  schema/校验/测试面三改, 超出"复查"动作
- **O-3 移除功能**（tags/categories 下线）: 四表迁移回滚+模块摘除 — 无收益动作, 不推荐

**风险注记**: O-1 下 usage_count 永远为 0, 管理面建 tag 的价值依赖 admin 主动运营;
若产品确认"标签=运营资产"则 O-1 无损。

## 5. 建议

O-1 维持现状, 本项**以"复查通过, 无改动"闭案**入台账; PRD 侧若日后要求用户自建, 按 O-2
另立设计单（含 ownership/去重/迁移三件）。
