# issue#3 回归套件草案 v2（dev1细化版，2026-12-12 04:05 PM令②）
> 依据：预研草案v1 + PM 12-12 04:05令②（补mentions端点断言+isActive过滤+双角色403/空态路径）
> 实体依据：User entity @Index(isActive)/isActive(col=is_active,default=true)/username/display_name
> 纪律：仅本地分支提交，零push（GitHub写入候12-12 10:00 kickoff终裁）

# issue#3 修复分支预研草案（dev1，分支=feature/issue3-username-select@a9ec4b0）

## 1. BE补丁（已落分支，1行）
backend/src/modules/user/user.service.ts L40：
- select数组加入 'username'（详见 git show HEAD）

## 2. FE配对契约核对结论：不完全兼容（新增发现2处）

### 2a. label字段错配
FE mention选项 label=`${u.name}（@${u.username}）`（v1.0.14 CommentList.tsx L214-219），
但BE User实体无`name`字段（仅displayName，col=display_name），GET /users直出实体无转换
→ BE补username后label渲染为 "undefined（@user1）"。
FE需1行补丁：`label: \`${u.displayName ?? u.username}（@${u.username}）\``（UserListItem类型同步加displayName?: string）

### 2b. 访问策略错配（P1级）
GET /users = @Roles('admin')（P0部署门QA审计决策：全量清单仅admin可见，user.controller.ts L17-24）。
非admin用户mention选择器拉取403 → .catch兜底空数组 → 普通用户选择器恒空，与username漏选无关。
与issue"双角色复现一致"吻合（admin=漏选致空；user1=403致空）。
建议：新增轻量端点 GET /users/mentions（仅JwtAuth无@Roles，仅返回id/username/displayName，零PII），
FE mention数据源切至此端点；GET /users admin-only策略保持不动（尊重P0审计门）。

## 3. 回归套件草案 v2（细化）

### 3.1 BE单测（user.service.spec.ts，目标4条）
- UT-1 `should_return_username_in_findAll_select_when_called`：findAll select含username（回归根因断言）
- UT-2 `should_return_only_3_fields_when_findMentions`：mentions仅返回id/username/displayName
  （断言结果对象无email/password/isActive/role/lastLoginAt键 — 零PII门）
- UT-3 `should_exclude_inactive_users_when_findMentions`：isActive=false用户被过滤
  （mock仓库 where:{isActive:true} 或结果断言剔除禁用户）
- UT-4 `should_return_empty_array_when_no_active_users`：全禁用 → []（非null非异常）

### 3.2 API回归（10条）
**GET /users 策略不变组：**
- API-1 admin token GET /users → 200；username全非空；条数与seed一致（12条）
- API-2 普通user token GET /users → 403（P0审计门策略不变断言）
- API-3 无token GET /users → 401（守卫链完整）
**GET /users/mentions 新端点组：**
- API-4 无token GET /users/mentions → 401（JwtAuth仍必需，非全开放）
- API-5 普通user token GET /users/mentions → 200；仅id/username/displayName三键；
  email零泄漏（响应体grep '"email"'=0）；username全非空
- API-6 admin token GET /users/mentions → 200（admin亦可用，双角色通行）
- API-7 isActive过滤：seed含1禁用户 → 响应不含该username；总数=active数
- API-8 空态：全部用户禁用 → 200 + []（HTTP层200，非403/500）
**comment联动画法：**
- API-9 comment创建带mentions=[存在的username] → 201，提及落库
- API-10 comment创建带未知username → 400 UNKNOWN_MENTION

### 3.3 E2E（双角色×双断点，4条）
- E2E-1 user1（普通）@375：mention选择器展开非空（修复前403→恒空路径回归）
- E2E-2 user1 @768：同上，选择器非空且可选中触发@提及
- E2E-3 admin @375：选择器非空，label=`displayName（@username）`（修复前"undefined（@user1）"回归）
- E2E-4 admin @768：同上 + 提及后通知接收方可解析username
- E2E补充断言：FE补丁后label fallback链 `displayName ?? username`（displayName缺失户不出现"undefined"）

### 3.4 覆盖矩阵小结
| 路径 | 修复前行为 | 修复后预期 | 用例 |
|------|-----------|-----------|------|
| admin GET /users | 200但label undefined | 200+label正确 | UT-1/E2E-3/4 |
| user GET /users | 403→空 | 403不变（策略门） | API-2 |
| user mentions | （不存在） | 200三字段 | API-5 |
| isActive过滤 | （不存在） | 禁用户不出现在mentions | UT-3/API-7 |
| 空态 | （不存在） | 200+[] | UT-4/API-8 |
| comment提及 | 未知名400 | 201/400语义不变 | API-9/10 |

## 4. 纪律
- 仅本地分支提交，不push（GitHub侧写入候12-12立项会裁决）；冻结ref零触碰
- 本v2为细化草案，实现随kickoff scope终裁后展开（mentions端点=领先候选，architect参评）

## 5. 套件v3落码清单（kickoff终裁⑦批准项，2026-12-12随本commit实现）
- BE实现：findMentions()（user.service.ts：select三字段+where isActive:true+username ASC）＋GET /users/mentions路由（user.controller.ts：无@Roles，全局JwtAuthGuard，裸数组经全局信封=终裁④契约）
- UT-1~4：user.service.mentions.spec.ts（findAll含username/三字段键集封闭/isActive过滤/空态[]）
- 路由契约×4：user.controller.mentions.spec.ts（mentions无roles元数据/findAll保admin/裸数组委托/装饰器护栏）
- API-11×4：comment.mention-notification.spec.ts（逐被提用户送达+收件人断言/不自通知/未知名静默跳过=语义修正：repo无UNKNOWN_MENTION 400/任务缺失404前置）
- API-12×3：user-summary.projection.spec.ts（六字段键集封闭含displayName/零PII断言/null透传）——BUG-2026-12-12-01 BE侧锚
- G4：降级FE侧UT mock（dev2域）；G2/G3：FE/E2E（dev2+QA域）；P1口径已内化于UT-2/API-12键集封闭实现
- 全量回归：345/345 PASS（55 suites），tsc --noEmit零错误
