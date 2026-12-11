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

## 3. 回归用例草案
- BE单测：findAll select含username；mentions端点仅返回3字段（断言无email/isActive）
- API回归：
  1. admin token GET /users → 200，12条，username全非空
  2. 普通user token GET /users → 403（策略不变断言）
  3. 普通user token GET /users/mentions → 200，username全非空，email零泄漏
  4. comment创建带mentions=[username] → 201；未知username → 400 UNKNOWN_MENTION
- E2E：user1+admin双角色x375/768断点，mention选择器展开非空，label="displayName（@username）"

## 4. 纪律
- 仅本地分支提交，不push（GitHub侧写入候12-12立项会裁决）；冻结ref零触碰
