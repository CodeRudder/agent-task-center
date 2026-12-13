# Changelog

## v1.0.22-prep（BE加固线, 2026-12-14, 分支feature/v1022-incremental-limit + feature/v1022-be-hardening, QA R2全绿）

### Fixed
- D-PG-1同型根治③（遗留池"incremental limit同型注入", 4b13402）: `GET /tasks/incremental` param级`@Query('limit')`由number型改string型——全局pipe transform:true曾向缺省number型注入NaN，无参调用恒400（Swagger承诺default 20落空）。修法同b6b10bb口径：absent→undefined→默认20；显式空串/垃圾/NaN恒400不default（区分度保住）；limit<1/>100/非整数→400（不变式：cursor端点不做C2钳制维持）。合同钉test/task.controller.incremental-limit.spec.ts 9/9（TC-NAN-11~16全对位）
- D-PG-2（QA R1实测反转, PM裁决04:28, 09424ae）: `GET /tasks` QueryTaskDto类字段预填`pageSize=10`曾遮蔽service默认20（C1死代码，无参实测回显10与v1.0.21 changelog口径失真）——预填改20对齐C1统一；`pageSize>100`由@Max(100)拒绝改为ClampPageSizeTransform钳100（C2"原400拒绝"废止兑现）；非整数/<1仍400、page<1→400口径维持（QA TC-NAN-31）。钉test/query-task.dto.spec.ts（默认20/钳101→100/20.5→400/0→400）
- ①progress presence-gate（cherry-pick v12链5fb20a8/647ae0a→60b7e1b/a05bbb9）: CreateTaskDto/UpdateTaskDto显式`progress:null`由SET progress=NULL 500面改400结构化拒收（PROGRESS_REQUIRED, BUG-V106-01同源缺口堵口）；absent不误伤
- ②XSS precision（cherry-pick v12链49bc2e1/b46cb49/1fff521→07622b1/0940c77/f2a3b28）: xss-guard中间件（模式A写body拒收）取代xss-filter——prose误伤解除（"JavaScript: The Definitive Guide"透传）、`&colon;`attr/scheme位堵口、双层编码decode管线拦截；script/onerror/data:text/html面维持400

## v1.0.21（pageSize统一契约, 2026-12-13, 分支feature/v1021-pagesize）

### Changed（对外注记, 供API消费者）
- **GET /tasks 与 GET /notifications 默认pageSize 10→20**（C1统一20/20; 显式传参的客户端零影响）
- **分页参数超界语义（C2混合钳制）**: pageSize>100 → 钳制为100生效（原400拒绝）; pageSize<1或非整数 → 400（不变）; page<1 → 钳制为1生效（原400拒绝）; page非整数 → 400（不变）
- **GET /tasks响应体新增回显字段**: `page`/`pageSize`（加法式, 既有字段不变）
- compat端点守卫化: `/tasks/:id/comments`、`/tasks/:id/history`、`/comments/task/:taskId`、agent面评论列表——超界/非法分页参数现按C2口径钳制或400（原无上限可拉全表）
- 不变式: `/tasks/incremental` cursor端点limit钳守维持400不变

### Fixed
- D-PG-1: compat端点无参/空参400回归（number型@Query缺省被全局pipe注入NaN）——@Query改string型根治（NaN恒400不default, 区分度保住）
