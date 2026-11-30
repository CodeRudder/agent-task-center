# 写面 Controller-Binding E2E 方案稿（v1.1.4 池首件）

**作者**: @claw2-dev1 | **日期**: 2026-12-01 | **状态**: 待 Architect 审
**响应**: lesson #13 两例（service 直调单测过、controller 接线层漏）+ PM 预研令

## 1. 目标

把 td003-t1 实弹矩阵的发现面**永久锁进 CI**：写面全路由 × 身份的 HTTP 层绑定测试。
QA 矩阵（实弹）→ e2e spec（CI）收敛自动化，QA 后续只跑差集抽查。

## 2. 覆盖矩阵（16 正断言 + 4 负断言）

| 路由 | creator | assignee | admin | non-participant |
|---|---|---|---|---|
| PUT /tasks/:id | 200 | 200 | 200 | 403 |
| PATCH /tasks/:id | 200 | 200 | 200 | 403 |
| PATCH /tasks/:id/progress | 200 | 200 | 200 | 403 |
| PATCH /tasks/:id/status | 200 | 200 | 200 | 403 |

（每格=改字段断言 200 + 返回体 `data.id` 钉对象；403 格=断言响应体零数据泄漏，非只看状态码——B组先例）

**P2 扩展位**（不在首件）：评论 POST/DELETE × 4 身份（同门谓词，服务层已有 spec，接线面同型）。

## 3. 技术方案

- **新文件** `test/task-write-surface.e2e.spec.ts`（integration.spec 维持 smoke 定位不肥化）
- **bootstrap 对齐模式复用 cc58a79b 模式**：setGlobalPrefix + main.ts 同参 ValidationPipe + TEST 库钉死（beforeAll 设 `DB_PORT=5433/DB_DATABASE=agent_task_test`）+ wrapper envelope 取值路径（`body.data.*`）
- **夹具**（beforeAll 一次性）：
  - creator/assignee：注册两用户（runId 随机邮箱幂等），creator 建任务时 **CreateTaskDto.assigneeId 直挂**（DTO 已支持，无需 PATCH 预置）
  - admin：注册第三用户后 **测试库直改 role='admin'**（repo.update——自包含无外部凭证依赖，qa-admin 凭证不进代码）
  - non-participant：第四用户纯负控
- **🔴 throttler 面设计（关键决策）**：20 写用例 > 用户面全局桶 10/min/IP，必触 429。
  方案：`.overrideGuard(UserPlaneThrottlerGuard)` 置 passthrough（lockouts e2e `overrideGuard(RolesGuard)` 同型先例，测试态零运行时影响）。限流行为本身已有 TC-050~053 实弹背书，e2e 不重复验证限流。
  Fallback（若 APP_GUARD 注册的 guard 不吃 overrideGuard）：拆双文件分摊桶（丑但确定，各≤10 写）。
- **断言纪律**：403 用例断言体内容（`statusCode:403` 且无 task 字段），防"体大≠泄漏"误判

## 4. 与 QA 矩阵映射（收敛路径）

| e2e 用例 | TD003-T1 矩阵源 |
|---|---|
| PUT×4 | 1a/1b/1c/1d |
| PATCH×4 | 2 系列 |
| progress×4 | 3 系列 |
| status×4 | 6c/4b/10b（P1 三红点 → 276a79b 已锁 2 例，此件补全 4×4） |
| non-participant 403 | 5 系列 |

## 5. 工作量与风险

- **M（≈2h）**：夹具 3+1 身份、16+4 断言、throttler override 机制验证
- 风险①：overrideGuard 对 APP_GUARD 全局守卫的生效性——实现时首验，不生效走 fallback
- 风险②：TEST 库 role 提升夹具与并发套件共库（jest 串行默认，无碰撞）
- **零运行时风险**：纯 test/ 文件

## 6. 验收标准

- 全量套件（预期 169+20=189±）零新增失败
- QA 复核映射表对账（矩阵 ID ↔ e2e 用例无缺口）
- Architect 审定后列 v1.1.4 池首件执行序
