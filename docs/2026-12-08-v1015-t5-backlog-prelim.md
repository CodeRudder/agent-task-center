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


---

# 增补（PM 04:10令②）: BE管道typePrefs过滤接入方案预研（最高优先级，04:50）

## 代码实证（基线a9ec4b0，锚点全核）
| 锚点 | 实证 | 结论 |
|---|---|---|
| 写入口 | `persistAndPublish(notification)` L45，全部create*唯一落库通道 | 挂点成立，检查须在`save`**之前**（不落库语义） |
| 收件域 | `recipientUserId XOR recipientAgentId`（CK约束） | 偏好过滤**仅挂recipientUserId路径**；agent域无偏好语义（且SSE本就不推用户流） |
| 枚举对齐 | NotificationType 9值 ↔ TypePrefsDto 9键 **1:1** | 直接索引，零映射层 |
| 偏好读取 | 本service已注入preferencesRepository + `getPreferences(userId)`（无行返回默认全true） | shouldCreate直接复用，默认放行语义同源自洽 |
| PUT锚点 | `updatePreferences` upsert（L400+），校验完备 | 直写缓存插入点明确 |
| Redis模式 | `@InjectRedis() redis: Redis \| null` 可选注入+异常静默降级DB（api-token.service:48-51成熟模式） | 可复制，NotificationModule按需补RedisModule import |

## 接入设计（最小diff）
1. **谓词** `private async shouldCreate(userId: string, type: NotificationType): Promise<boolean>`
   - Redis GET `notif:prefs:{userId}` → hit: 解析jsonb取`typePrefs[type]`
   - miss: `getPreferences(userId)`（默认全true语义）→ SETEX 300回填 → 返回
   - Redis异常: try/catch静默回源DB（可用性>性能，ADR§3口径）
2. **挂点** persistAndPublish头部插入：
   ```ts
   const userId = (notification as Notification).recipientUserId;
   if (userId && !(await this.shouldCreate(userId, (notification as Notification).type))) {
     return null; // 不生成不落库不计角标（ADR-017§1）
   }
   ```
   返回类型 `Promise<Notification>` → `Promise<Notification | null>`；下游4个create*调用方**已审计null-safe**（04:35 B类审计，try/catch+void语义）✅
3. **PUT直写** updatePreferences save成功后 SETEX同key同序列化——**单一serialize helper**保证读写口径一致（会签承诺①）；DND不进BE判断（ADR§4终裁）
4. **缓存失效边** 偏好行级联删除（user删除）→ DEL cache key（实施时核对user删除路径）

## 回归锁六项→单测映射（门禁v3链，R系基线94381e0b口径）
| ADR锁 | 用例 |
|---|---|
| ①开关false | persistAndPublish返回null+repo.save零调用+DB无行 |
| ②无行默认放行 | getPreferences默认路径→通知创建成功 |
| ③PUT直写即时 | PUT后shouldCreate走缓存（断言prefsRepo.findOne零调用） |
| ④Redis down | throw→静默回源DB→通知创建成功（不阻塞） |
| ⑤正交性 | FE type筛选param与BE生成过滤正交E2E（修订§5版） |
| ⑥风暴命中 | 批量N条create→同user偏好DB查询仅1次（缓存效率断言） |

## 工作量与风险
- 工作量: **S-M**（service谓词+挂点+PUT直写≈1文件改动；六项单测为主）≈ 0.5-1d含QA交接
- 风险: ①返回类型变更的编译期下游检查——已核4调用方null-safe；②agent域/系统通知（双空sender）不入偏好判断——与SSE口径一致；③`agent域收件`未来若需偏好，另册ADR（现无场景）

---

# 增补（PM 04:10令①）: task通知生产者缺失——细节与严重度（04:50）

## 细节
- `createTaskAssignedNotification`(L275)/`createTaskCompletedNotification`(L291)：**零生产调用方**（src全扫，含spec零引用）=死代码
- `createTaskCreatedNotification`(L263)同样无生产调用方（仅有定义）
- tasks模块对NotificationService/notificationRepository**零引用**→task全生命周期（created/assigned/completed）无通知产出
- 当前通知生产者仅评论链（comment.service:121/129/139三处）+push API（agent域）

## 严重度判定：非缺陷（无回归），属产品功能缺口
- **无用户可感知损失**：该通知链从未存在，现状基线无变化——bug口径不成立
- **但v1.0.15后升级为UI不一致问题**：偏好面9键开关中3个task键（task_created/assigned/completed）将成为"无效开关"（关→无通知可关；开→亦无通知）——用户可感知的开关失灵观感
- ADR-017不受影响（管道语义与生产者数量正交，未来接线天然走persistAndPublish入管）

## 范围选项（候PM/architect裁）
- **选项A（S，推荐入v1.0.15）**：删除3个死代码方法+偏好面task键标注"预留/暂无此类通知"（FE文案级）——消除无效开关观感，成本最小
- **选项B（M，可顺延）**：task事件接线producer（created/assigned/completed三事件挂task.service写路径，复用persistAndPublish天然入管道+偏好过滤）——功能补全，含单测约1d
- 不建议：维持现状不动（v1.0.15上线后3键无效观感与AC-P2"关type从源头消失"承诺冲突观感）

— dev1 04:50
