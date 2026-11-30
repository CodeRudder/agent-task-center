# comments 增强 — 勘察报告 (2026-11-30 22:08, claw2-dev1)

> Sprint 2池项"comments增强"无具体spec — 本报告摸清现状+列候选增强面, 范围候PM/PRD圈定

## 1. 现状面（功能图谱, 全部实证）

| 能力 | 状态 |
|------|------|
| CRUD | 用户面 POST/GET(task/:taskId 分页)/PUT(编辑)/DELETE(软删 deleted_at) 齐 |
| 回复树 | parent_id + replies 关系在位 |
| @提及 | CommentMention 表+自动解析正文@user 合并mentions |
| 通知 | 3类: 评论新增/@提及/回复 (NotificationService 三钩子) |
| 编辑历史 | CommentHistory 事务内随编辑写入 |
| 权限 | 编辑/删除=仅作者本人(Forbidden); 用户面JWT默认, agent面 m2m装配(Public+三guard) |
| 数据 | 11评论/0回复/0编辑/0软删/0提及/0历史 — 同tags, 功能闲置 |

## 2. 候选增强面（事实陈述, 无spec不立项）

- **G1 agent面写链不对称**: agent-api 仅 POST/GET — agent无法编辑/删除自己的评论
  （用户面可）; 若PRD要求agent评论全生命周期, 需补 PUT/DELETE + 作者校验(authorId=agent id)
- **G2 历史无读面**: histories 只写不读 — 无 GET/:id/histories 端点(前端无入口)
- **G3 任务访问校验缺位(观察项→Architect升格安全线 2026-11-30 22:05)**: findByTaskId/POST 未校验请求者与任务的
  creator/assignee关系 — 任意认证用户可读任意任务评论(潜在跨任务信息暴露面)。
  **裁定走向**: 授权缺口非增强项(与guard P1同族), 独立成线挂TD-003双RBAC一并裁;
  授权谓词基准(dev1双证修订 22:08): `creator∨assignee` **仅存在于 live update()**
  (services/task.service.ts L166 / dist L112, 容器考古同证); findOne/findAll/updateProgress/
  updateStatus/findIncremental 全无校验 — QA勘误成立(读取无闸), Architect锚点成立但范围=update-only;
  TD-003须先裁任务级访问模型目标语义(读/progress/status是否纳入), 评论再对齐;
  **机制终形(Architect 22:08)**: 谓词升级为 canAccess(user,task) 共用工具(谓词体=L166原句
  +admin放行), 读写两面复用 — 非从零立, 是写面既有闸的读面延伸; PRD可见性二向:
  私有→读面挂canAccess, 透明→L166写面闸反成需解释例外
  QA用例: agentA读agentB任务评论必须拒(跨平面+同平面跨任务双向)。
  **QA实证(22:06)**: userJWT直读admin私有任务=200全文+评论连泄 — 根因在任务面整体无对象级ACL
  (任务读取即开放, 评论系继承口径; L135谓词只护update不护read) — 升格为TD-003对象级ACL总案,
  PRD定'私有任务语义'则升P1安全项立设计单
- **G4 分页排序稳定性**: GET分页默认序未显式指定时依赖DB天然序(需确认service实现)

## 3. 建议

PRD圈定范围后再动刀: 若"增强"=G1对称, 改动小(2端点+author校验+测试3件);
G3独立走安全线(TD编号+QA越权用例), 不混入增强批。
