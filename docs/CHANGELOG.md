# Changelog

## v1.0.22-prep（加固线·进行中, 2026-12-14, 分支feature/v1022-incremental-limit）

### Fixed
- D-PG-1同型根治（遗留池"incremental limit同型注入"）: `GET /tasks/incremental` param级`@Query('limit')`由number型改string型——全局pipe transform:true曾向缺省number型注入NaN，无参调用恒400（Swagger承诺default 20落空）。修法同b6b10bb口径：absent→undefined→默认20；显式空串/垃圾/NaN恒400不default（区分度保住）；limit<1/>100/非整数→400（不变式：cursor端点不做C2钳制维持）。合同钉test/task.controller.incremental-limit.spec.ts 9/9（含TC-NAN-15边界1/100、TC-NAN-16 since+limit组合透传），全量回归68套件/432用例PASS

## v1.0.21（pageSize统一契约, 2026-12-13, 分支feature/v1021-pagesize）

### Changed（对外注记, 供API消费者）
- **GET /tasks 与 GET /notifications 默认pageSize 10→20**（C1统一20/20; 显式传参的客户端零影响）
- **分页参数超界语义（C2混合钳制）**: pageSize>100 → 钳制为100生效（原400拒绝）; pageSize<1或非整数 → 400（不变）; page<1 → 钳制为1生效（原400拒绝）; page非整数 → 400（不变）
- **GET /tasks响应体新增回显字段**: `page`/`pageSize`（加法式, 既有字段不变）
- compat端点守卫化: `/tasks/:id/comments`、`/tasks/:id/history`、`/comments/task/:taskId`、agent面评论列表——超界/非法分页参数现按C2口径钳制或400（原无上限可拉全表）
- 不变式: `/tasks/incremental` cursor端点limit钳守维持400不变

### Fixed
- D-PG-1: compat端点无参/空参400回归（number型@Query缺省被全局pipe注入NaN）——@Query改string型根治（NaN恒400不default, 区分度保住）
