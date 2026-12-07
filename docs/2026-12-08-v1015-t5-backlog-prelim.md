# v1.0.15 T5三债项预研（Dev1）— getUsers分页化 + return null防御分支清单化

- 日期: 2026-12-08 04:15
- 分支: `dev1/v1015-backlog-prelim`（基线 origin/main @ a9ec4b0）
- 性质: 仅预研产出方案与清单，**不改任何v1.0.14冻结物料**
- 依据: PM 2026-12-08 04:00 指令（v1.0.15 backlog前置预研）

---

## 债项1: getUsers分页化方案

### 现状（代码实证）
| 位置 | 现状 | 问题 |
|---|---|---|
| `backend/src/modules/user/user.controller.ts:22-24` | `@Get()` → `userService.findAll()` | 全量返回User[]，无分页，无query校验 |
| `backend/src/modules/user/user.service.ts:56` | `findAllWithPagination(query: UserQueryDto)` 已实现 | **已实现但未接线**（死能力） |
| `backend/.../user-response.dto.ts:51` | `UserListResponseDto {users,total,page,pageSize}` 已定义 | 同上 |
| `frontend/src/services/userService.ts:315` | `getUsersPaged` 已按 `page/pageSize` 传参 | 后端忽略参数 → 前端注释"返回全量由页面slice兜底"（客户端假分页） |
| `frontend/src/services/userService.ts:33` | 旧版 `UserService.getUsers`（非分页） | 页面零调用（仅定义），死代码候选 |

### 目标方案（v1.0.15实施）
1. **后端接线**（改动最小，收益最大）:
   - `user.controller.ts` `@Get()` 改为注入 `@Query() query: UserQueryDto` → `findAllWithPagination(query)`
   - 响应从 `User[]` 变为 `UserListResponseDto {users,total,page,pageSize}` — **破坏性变更**
2. **消费方审计**（实施前必须完成）:
   - 全仓扫描 `GET /users` 直接调用点，确认全部走 `getUsersPaged` 映射层
   - `getUsersPaged` 内 `raw.users` 已兼容新结构；移除"全量slice兜底"路径，改为信任后端分页
3. **死代码清理**: 删除前端旧版 `UserService.getUsers`（line 33）及 `UserListParams`（若仅其使用）
4. **测试计划**:
   - 后端: controller层单测（分页参数透传、越界page、pageSize上限）、响应shape断言
   - 前端: `UserManagementPage.test.tsx` 补真实分页语义断言
   - 回归: 其他 `/users` 消费点冒烟
5. **工作量评估**: S（半天内含测试，前提是消费方审计无暗桩）

### 风险
- 响应shape破坏性变更：若有未发现消费方直接 `map` 数组将崩溃 → 实施前置任务=全量消费方审计
- `UserQueryDto` 校验口径需与前端 `getUsersPaged` 参数逐字对齐

---

## 债项2.5: node_modules（第三债项，已据PM提案2026-12-08-v1015-scope-pm-proposal补齐）

### 现状（代码实证）
| 位置 | 现状 | 问题 |
|---|---|---|
| `frontend/` | **无 `.dockerignore`** | `Dockerfile:11 COPY . .` → 每次构建上下文含 457MB node_modules（另有dist/测试产物堆积） |
| `backend/.dockerignore` | 已存在且正确排除 node_modules ✅ | 前后端卫生不对齐 |

### 目标方案
1. 新增 `frontend/.dockerignore`（对齐backend口径：node_modules/dist/coverage/*.log/.git/test产物）
2. 收益：FE构建上下文从~500MB级降至~50MB级，构建提速+缓存命中改善
3. 验证：`docker build` 前后对比 `Sending build context` 体积；镜像digest不变性核对（层内容不受影响）
4. 工作量: XS（半小时含验证）

---

## 债项2: return null防御分支清单化

全后端扫描 `return null`（非spec）共 **17处 / 7文件**，分类如下：

### A类·认证语义null（合法，需文档固化）— 7处
| 文件:行 | 场景 | 下游契约 | 风险 |
|---|---|---|---|
| `auth/auth.service.ts:93` | validateUser: 用户不存在/isActive=false | 调用方须映射401 | 低（实施时验证LocalStrategy已处理） |
| `auth/auth.service.ts:99` | validateUser: bcrypt失败 | 同上 | 低 |
| `auth/auth.service.ts:109` | findById: 不存在/非激活 | 同上 | 低 |
| `agents/services/api-token.service.ts:108` | validateApiToken: 前缀不符 | Guard须reject→401 | 低 |
| `agents/services/api-token.service.ts:128,136,141` | token查无/过期 | 同上 | 低 |

### B类·通知跳过语义null（需调用方guard审计）— 4处
| 文件:行 | 场景 | 审计要求 |
|---|---|---|
| `notification/notification.service.ts:277` | createTaskAssignedNotification: 无assigneeId | 调用方不得对返回值直接解引用 |
| `notification/notification.service.ts:293` | createTaskCompletedNotification: 无creatorId | 同上 |
| `notification/notification.service.ts:309` | createCommentAddedNotification: 无task.creatorId | 同上 |
| `notification/notification.service.ts:360` | 回复通知: 自评自复不发 | 同上 |

✅ **审计已完成（2026-12-08 04:35，只读）**:
- `createCommentAddedNotification`←comment.service.ts:121：调用方三重前置守卫（fullComment/task真值+creatorId≠userId预滤），方法内再防御——契约安全✅
- `createCommentReplyNotification`←comment.service.ts:139：调用方预检(parentId&&parent)+外层try/catch（通知失败不影响评论创建）✅
- **新发现①**：`createTaskAssignedNotification`/`createTaskCompletedNotification`零生产调用方（连spec都无引用）=**死代码**，v1.0.15可顺带删除
- **新发现②（给architect）**：task模块对notification零引用→task生命周期通知生产者整体缺失；ADR-017管道接入后choke point当前只守评论类生产者，未来task事件接线复用persistAndPublish即可（ADR无需变更）

### C类·映射器防御null（合法，低优先）— 2处
- `agents/dto/agent-summary.dto.ts:28`、`user/dto/user-summary.dto.ts:28`: 映射器守卫，确认调用方有filter(Boolean)兜底。

### D类·工具内部null（合法，免动作）— 3处
- `common/middleware/xss-filter.middleware.ts:54,63,71`: 递归净化器内部null穿透，属实现细节。

### 清单结论
- 无需行为修复: 12处（A+C+D），补注释固化契约即可
- 需调用方审计: **B类4处**（v1.0.15实施项，工作量XS-S）
- 模式建议: 固化约定"null=业务性跳过/未命中，调用方必须显式处理"，写入CONTRIBUTING.md

---

## 待PM/架构确认（启动会输入）
1. ~~第三债项是什么~~ → **已确认=T5工程债3条（pageSize/node_modules/return-null形化，PM提案503dfbce终裁口径）**，本文档三条全覆盖
2. getUsers分页化属于**破坏性API变更**（`User[]`→`UserListResponseDto`）：是否纳入v1.0.15窗口，还是跟随大版本？前端`getUsersPaged`映射层已兼容新结构，风险可控
3. B类通知null若调用方审计发现真实缺陷，按bug流程单独开单还是随v1.0.15一并修？
4. T5债3条验收口径已定（各自单测+门禁v3链复用，R系基线=12-07 QA报告94381e0b）——本预研方案与该口径对齐无冲突

— Dev1, 2026-12-08 04:20（预研完成，分支已推送origin）
