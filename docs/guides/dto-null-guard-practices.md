# DTO Null 守卫工程实践指南

> 适用范围：本仓所有 NestJS DTO 的编写与修改。
> 依据：BUG-2026-12-27-01（progress:null→500）修复 + P2 三批扩面（2026-12-27）。
> 读者：后续在本仓写 DTO 的开发 agent / 人。**写 DTO 前必读本篇 §2 判定规则。**

---

## 1. 背景与问题：progress:null → 500 案例

### 1.1 案例（BUG-2026-12-27-01）

客户端对 `POST /tasks` 显式传 `"progress": null`，请求穿透校验直达数据库：

```
QueryFailedError: null value in column "progress" ... violates not-null constraint
  → PG 23502 not-null violation → 全局异常兜底 → 500
```

### 1.2 根因链

```
@IsOptional 对 null 跳过全部校验        （第1环：校验层漏）
  → null 进入服务层 Object.assign/save  （第2环：服务层穿透）
  → TypeORM 不触发实体 default          （第3环：默认值失效）
  → NOT NULL 列拒收 → PG 23502 → 500   （第4环：DB拒收泄500）
```

### 1.3 两个关键机制（必须牢记）

1. **`@IsOptional()` 对 `null` 和 `undefined` 都放行**。它只等价于
   `value !== null && value !== undefined` 才校验——显式 null 携带的"拒收意图"被静默吞掉。
2. **TypeORM 实体 `default` 只对 `undefined` 生效**。显式 `null` 不触发列默认值。
   对照实验（探针 spec 实证）：
   - 请求**不带** `progress` → 201，落库 0（缺省 → undefined → default 生效）✅
   - 请求带 `progress: null` → 500（显式 null → default 不生效 → NOT NULL 列拒收）❌

---

## 2. 判定规则（核心，先查实体再写 DTO）

| 实体列定义 | DTO 范式 | null 行为 |
|---|---|---|
| `@Column({ nullable: false })` 或省略 nullable（NOT NULL 列） | **范式化拒 null**（§3） | null → 400 + `XXX_REQUIRED` |
| `@Column({ nullable: true })` | **保留 `@IsOptional()`** | null/缺省都放行（列可存 null） |

补充规则：

1. **Create / Update 两侧都要覆盖**。只修 CreateDto 的话，UpdateDto 仍是 null 穿透面
   （P2 批1 全部是 Update 面、批3 全部是 Create 面，两侧都要查）。
2. **服务层字段赋值守卫 `dto.x !== undefined` 拦不住 null**（null !== undefined 为 true，
   null 会被赋值落库）。凡此类守卫必须配套收紧为 `dto.x != null`。
   先例：`task-dependency.service.ts`（commit 03e841f，审计#17）：
   ```ts
   // 由 !== undefined 收紧为 != null，防绕过管道直调服务时null穿透落库
   if (dto.dependencyType != null) { ... }
   ```
3. 判定依据是**实体列 nullability**（DB 真相），不是 DTO 现状。实体与 DB 漂移时先修漂移
   （见 §8 漂移修复记录）。

---

## 3. 标准范式（NOT NULL 列字段，照抄本仓实现）

来源：`src/modules/task/dto/task.dto.ts`（CreateTaskDto，commit 1b1abb9）：

```ts
// BUG-2026-12-27-01: undefined（缺省）跳过校验（可选语义保留，服务层默认0），
// null 显式拒绝为 400 PROGRESS_REQUIRED，不再穿透 DB 触发 500。
@ValidateIf((_, value) => value !== undefined)
@IsDefined({ message: 'PROGRESS_REQUIRED: progress must not be null' })
@IsInt()
@Min(0)
@Max(100)          // 原有校验全部保留，只叠前两个装饰器
progress?: number;
```

范式语义（三态完整）：

| 请求形态 | 结果 |
|---|---|
| 不传字段（undefined） | 跳过校验 → 走实体默认（可选/缺省语义保留）→ 201/200 |
| 传 `null` | `@IsDefined` 拒收 → **400 + `XXX_REQUIRED`** |
| 传合法值（含 `0`/`false` 等 falsy） | 原有校验正常执行 → 放行落库 |

> `@ValidateIf((_, v) => v !== undefined)` 是关键：把校验开关从"@IsOptional 的
> null+undefined 双放行"改为"仅 undefined 跳过"，null 落入 `@IsDefined` 拒收。

---

## 4. 错误码规范

- 格式：`UPPER_SNAKE_CASE_REQUIRED`，message 一律 `'CODE: 描述'`。
- 现有码：`TITLE_REQUIRED` / `PROGRESS_REQUIRED` / `STATUS_REQUIRED` / `PRIORITY_REQUIRED` /
  `SORT_ORDER_REQUIRED` / `COMPLETED_REQUIRED` / `NAME_REQUIRED` / `CATEGORY_REQUIRED` /
  `COLOR_REQUIRED` / `IS_ACTIVE_REQUIRED` / `DEFAULT_PRIORITY_REQUIRED` /
  `ESTIMATED_MINUTES_REQUIRED` / `MAX_CONCURRENT_TASKS_REQUIRED` / `DEPENDENCY_TYPE_REQUIRED` /
  `IS_BLOCKING_REQUIRED` / `AUTO_RESOLVE_REQUIRED` 等。
- 命名：`<字段名大驼峰转大写下划线>_REQUIRED`。
- **QA 按 code 断言**（spec 里 `code` 列与 body 匹配），已有码禁止随意改名——改码=破坏回归。

---

## 5. PartialType 陷阱（P2 批2 实证）

**陷阱**：`class UpdateXDto extends PartialType(CreateXDto)` 会给**全部字段**叠加
`@IsOptional()`——即使 Create 侧已范式化拒 null，Update 侧的 null 依然被跳过、穿透 DB。

**规则**：Update DTO 含 NOT NULL 列字段时，必须**脱离 PartialType 改显式类**：
- NOT NULL 列字段：照 §3 范式写（`@ValidateIf + @IsDefined`）；
- nullable 列字段：保留 `@IsOptional()`（null 合法）。

先例（commit 2699102 / b9f4f3e / 3e1f31c / 53dce81，探针 fcc0d21）：
`UpdateCategoryDto` / `UpdateTagDto` / `UpdateTemplateDto` / `UpdateAgentDto`。

实例（`src/modules/templates/dto/update-template.dto.ts`，显式类）：

```ts
export class UpdateTemplateDto {
  @ApiPropertyOptional({ maxLength: 255 })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'NAME_REQUIRED: name must not be null (NOT NULL column)' })
  @IsString()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()          // nullable 列（description）：保留 IsOptional，null 合法
  @IsString()
  description?: string;
  // ...category/defaultPriority/estimatedMinutes/isActive 同 name 范式（NOT NULL 列）
}
```

---

## 6. 测试标准：4 断言（探针 spec 模式）

探针文件：`test/integration/dto-null-guard-p2.probe.spec.ts`（批1，表驱动；批2/批3 同族
`dto-null-guard-p2-batch2.probe.spec.ts` 及 4af076c 批3 spec，后续批次在表里追加行）。

每个受守卫字段必须过 **4 断言**：

| # | 断言 | 内容 |
|---|---|---|
| ① | **拒 null** | 显式 `{"field": null}` → **400** + body 含 `XXX_REQUIRED`；**禁止 500 / PG23502** |
| ② | **零污染** | ①发生 400 时，真库断言该行字段值 + `updated_at` 均不变（校验先于落库） |
| ③ | **缺省回归** | 不传该字段 → 原 201/200 行为不变，落列默认值（可选语义保留） |
| ④ | **类型守恒** | falsy 合法值（`false`/`0`/`''` 视列语义）放行并正确落库——防范式误伤 |

真库验证红线：

- 只打 **TEST 库（端口 5433 / `agent_task_test`）**，零触碰 PROD（3001/5432/5434）。
- 留痕数据统一 `PROBE-` 前缀（如 `PROBE-DTO-NULL-P2-<runId>`），**只留痕不清理、不删行**。
- 层1 校验断言须镜像 `src/main.ts` 全局 ValidationPipe（`whitelist` +
  `forbidNonWhitelisted` + `transform` + `enableImplicitConversion: false`）。
- Agent 面 spec 注意 THROTTLE/限流环境抬升（见 §7 已知坑2）。

---

## 7. 接入模板

### 7.1 新 DTO / 存量 DTO 加固 5 步 checklist

1. **查实体 nullability**：打开对应 `*.entity.ts`，逐字段确认 `@Column` 的 `nullable`；
   实体与 TEST 库实际列不一致时先走漂移修复流程。
2. **选范式**：NOT NULL 列 → §3 范式（Update 侧若为 PartialType 先按 §5 显式类化）；
   nullable 列 → 保留 `@IsOptional()`。
3. **定错误码**：按 §4 命名 `<FIELD>_REQUIRED`，不改已有码。
4. **补 4 断言**：按 §6 表驱动模式在探针 spec 追加行（含 falsy 合法值用例）。
5. **全量绿再 push**：相关 jest 全量 + `npm run build` 通过后提交；
   commit message 标注 `fix(scope): <端点> <字段>拒null（P2批N/BUG-xxx）` 风格。

### 7.2 已知坑清单（前人踩过，直接绕开）

1. **`CreateTaskDependencyDto.taskId`：管道阶段 URL 参数不回填 body**。
   路由 `POST /tasks/:taskId/dependencies` 的 `@Param('taskId')` 与 `@Body() dto`
   是两个来源，`dto.taskId` 不会被自动填充——测试/调用时必须在 **body 显式携带 taskId**，
   否则校验报错不是你预期的字段。
2. **`AgentRateLimitGuard` 429**：Agent 面限流按 agent 身份（`request.user.id`，无身份按 IP）
   在 **Redis 固定窗口 60s 计数，跨 suite 共享**。高频探针 spec 必须在测试进程 env 抬升阈值
   （如 `THROTTLE_LIMIT`/`AGENT_RATE_LIMIT_WRITE`），防 10/min 写限流误伤断言；
   生产默认阈值不变。

---

## 8. 参考实现索引（按时间线）

| 主题 | Commit | 内容 |
|---|---|---|
| BUG-2026-12-27-01 探针 | 2145840 | progress:null 两平面行为实证 |
| **BUG-01 修复** | **1b1abb9** | 三 DTO progress 范式化拒 null（范式源头） |
| BUG-01 扩容 | bfa27ff | CreateTaskDto/UpdateTaskDto/CreateAgentTaskDto 的 status/priority |
| P2 批1（Update 面） | 1e316a4 / 30d363e / 03e841f / ae65322 | notifications.title、subtasks 3字段、task-dependencies 3字段+服务守卫收紧、projects name/status |
| P2 批2（PartialType 类化） | 2699102 / b9f4f3e / 3e1f31c / 53dce81 + 探针 fcc0d21 | UpdateCategoryDto/UpdateTagDto/UpdateTemplateDto/UpdateAgentDto 显式类化；四端点16用例探针 |
| P2 批3（Create 面） | 3af2293 / 3ea9f7b / 2a8808c / 4dbeeaa / 3b7c0e9 / daa4bbe / 2ae9901 + 探针 4af076c | templates / agents / projects / categories / tags / subtasks / task-dependencies 共 7 端点 Create 面（70 用例） |
| TEST 库漂移修复记录 | 693457c | `docs/db/2026-12-27-testdb-schema-drift-fixes.md`（task_templates.category 对齐实体 NOT NULL DEFAULT general 等） |

配套资料：

- 执行卡：`team-docs/tasks/P2-null-guard-execution-card-dev2-2026-12-27.md`（§一/§二 断言标准出处）
- 验收 QA 报告：`reports/sprint/acc-p2-null-guard-batches-20261227.md`（三批 46 项 PASS）
- 更早先例：BUG-V106-01 `title` 拒 null（本范式的第一处落地，progress 修复即照此办理）

---

*维护约定：后续新增字段守卫按 §7 checklist 接入，并在 §8 表格追加 commit 行；探针 spec 表驱动追加用例行，不另起新文件。*
