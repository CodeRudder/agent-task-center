# API Documentation - Agent Task Management System

## Overview
- **Base URL**: `http://localhost:3001/api/v1`
- **Authentication**: Two planes — user plane (JWT Bearer, RBAC admin/user) and agent plane (API key `at_*` Bearer, ADR-002). All endpoints require auth except health check
- **Content-Type**: `application/json`

---

## Authentication

All API endpoints (except health check) require JWT authentication.

**Header**:
```
Authorization: Bearer <your-jwt-token>
```

### Agent Plane (ADR-002)

Agent API 使用 API Key（`at_<keyId8>_<secret32B base64url>`），签发/撤销/重生成经 agent-auth 端点（见 `/api/docs` Swagger）：
- 服务端仅存 SHA-256 哈希，唯一索引 O(1) 校验
- 撤销或重生成后旧 token 立即失效（含并发竞态验证）
- 有效期 365 天；agent token 携带至用户平面一律 403
- 90s Redis 认证缓存，撤销主动失效，Redis 故障自动降级 DB

---

## Endpoints

### 1. Health Check

**Endpoint**: `GET /api/v1/health`

**Description**: Check service health status

**Authentication**: Not required (public endpoint)

**Response**:
```json
{
  "status": "ok",
  "timestamp": "2026-03-04T07:19:12.000Z"
}
```

**Status Codes**:
- `200 OK`: Service is healthy

---

### 2. Task Management

#### 2.1 Create Task

**Endpoint**: `POST /api/v1/tasks`

**Description**: Create a new task

**Authentication**: Required

**Request Body**:
```json
{
  "title": "Implement user authentication",
  "description": "Add JWT-based authentication system",
  "status": "TODO",
  "priority": "HIGH",
  "progress": 0,
  "dueDate": "2024-12-31T23:59:59Z",
  "assigneeId": "uuid-of-assignee",
  "parentId": "uuid-of-parent-task"
}
```

**Field Validation**:
- `title` (required): string, 1-100 characters
- `description` (optional): string, 0-2000 characters
- `status` (optional): enum ["TODO", "IN_PROGRESS", "DONE", "CANCELLED"], default: "TODO"
- `priority` (optional): enum ["LOW", "MEDIUM", "HIGH", "URGENT"], default: "MEDIUM"
- `progress` (optional): integer, 0-100, default: 0
- `dueDate` (optional): ISO 8601 date string
- `assigneeId` (optional): UUID string
- `parentId` (optional): UUID string

**Response**:
```json
{
  "id": "uuid-of-task",
  "title": "Implement user authentication",
  "description": "Add JWT-based authentication system",
  "status": "TODO",
  "priority": "HIGH",
  "progress": 0,
  "dueDate": "2024-12-31T23:59:59Z",
  "assigneeId": "uuid-of-assignee",
  "parentId": "uuid-of-parent-task",
  "createdAt": "2026-03-04T07:20:00.000Z",
  "updatedAt": "2026-03-04T07:20:00.000Z"
}
```

**Status Codes**:
- `201 Created`: Task created successfully
- `400 Bad Request`: Invalid input data
- `401 Unauthorized`: Missing or invalid JWT token

---

#### 2.2 Get All Tasks

**Endpoint**: `GET /api/v1/tasks`

**Description**: Retrieve all tasks

**Authentication**: Required

**Query Parameters**:
- `status` (optional): Filter by status
- `priority` (optional): Filter by priority
- `assigneeId` (optional): Filter by assignee

**Response**:
```json
[
  {
    "id": "uuid-of-task",
    "title": "Task title",
    "description": "Task description",
    "status": "TODO",
    "priority": "MEDIUM",
    "progress": 0,
    "dueDate": null,
    "assigneeId": null,
    "parentId": null,
    "createdAt": "2026-03-04T07:20:00.000Z",
    "updatedAt": "2026-03-04T07:20:00.000Z"
  }
]
```

**Status Codes**:
- `200 OK`: Tasks retrieved successfully
- `400 Bad Request`: Unknown query parameter — **`limit`/`offset`/`page`/`pageSize` 均 400，此为既定合同（v1.2.x P2-3 裁定，非缺陷）**。本域分页唯一合法参数为 `pageSize`（若需分页请用 `pageSize`；agents 域的 `limit` 参数不适用于 tasks 域）。机制：全局 ValidationPipe `forbidNonWhitelisted: true`，QueryTaskDto 白名单外字段一律拒绝。
- `401 Unauthorized`: Missing or invalid JWT token

---

#### 2.3 Get Task by ID

**Endpoint**: `GET /api/v1/tasks/:id`

**Description**: Retrieve a specific task by ID

**Authentication**: Required

**Path Parameters**:
- `id`: UUID of the task

**Response**:
```json
{
  "id": "uuid-of-task",
  "title": "Task title",
  "description": "Task description",
  "status": "TODO",
  "priority": "MEDIUM",
  "progress": 0,
  "dueDate": null,
  "assigneeId": null,
  "parentId": null,
  "createdAt": "2026-03-04T07:20:00.000Z",
  "updatedAt": "2026-03-04T07:20:00.000Z"
}
```

**Status Codes**:
- `200 OK`: Task retrieved successfully
- `404 Not Found`: Task not found
- `401 Unauthorized`: Missing or invalid JWT token

---

#### 2.4 Update Task (Partial Update)

**Endpoint**: `PATCH /api/v1/tasks/:id`

**Description**: Partially update a task's fields

**Authentication**: Required

**Path Parameters**:
- `id`: UUID of the task

**Request Body** (all fields optional):
```json
{
  "title": "Updated task title",
  "description": "Updated description",
  "status": "IN_PROGRESS",
  "priority": "HIGH",
  "progress": 50,
  "dueDate": "2024-12-31T23:59:59Z",
  "assigneeId": "uuid-of-new-assignee"
}
```

**Important Notes**:
- This endpoint uses **PATCH** method (not PUT)
- Only include fields you want to update
- **progress** field can be updated here (0-100)

**Response**:
```json
{
  "id": "uuid-of-task",
  "title": "Updated task title",
  "description": "Updated description",
  "status": "IN_PROGRESS",
  "priority": "HIGH",
  "progress": 50,
  "dueDate": "2024-12-31T23:59:59Z",
  "assigneeId": "uuid-of-new-assignee",
  "parentId": null,
  "createdAt": "2026-03-04T07:20:00.000Z",
  "updatedAt": "2026-03-04T07:25:00.000Z"
}
```

**Status Codes**:
- `200 OK`: Task updated successfully
- `400 Bad Request`: Invalid input data
- `404 Not Found`: Task not found
- `401 Unauthorized`: Missing or invalid JWT token

---

#### 2.5 Update Task Progress

**Endpoint**: `PATCH /api/v1/tasks/:id/progress`

**Description**: Update only the progress field of a task

**Authentication**: Required

**Path Parameters**:
- `id`: UUID of the task

**Request Body**:
```json
{
  "progress": 75
}
```

**Field Validation**:
- `progress` (required): integer, 0-100

**400 文案口径（v1.2.2 / P2-5 统一，user 平面 + agent 平面 UpdateProgressDto 一致）**：
- progress **缺失或 null** → `400` + `PROGRESS_REQUIRED: ...`（@IsDefined；非整数额外含 `PROGRESS_REQUIRED: progress must be an integer (0-100)`）
- progress **越界**（<0 或 >100）→ `400` + `PROGRESS_RANGE: ...`（@Min/@Max）
- class-validator 聚合语义：null 时可能同时返回上述多条 code 文案（message 数组），属正常行为
- 空 body `{}` → 400 + 字段级 `PROGRESS_REQUIRED` 文案（DTO 层判定，见 §Error Responses 注记）

**Response**:
```json
{
  "id": "uuid-of-task",
  "progress": 75,
  "updatedAt": "2026-03-04T07:30:00.000Z"
}
```

**Status Codes**:
- `200 OK`: Progress updated successfully
- `400 Bad Request`: Invalid progress value（文案口径见上）
- `404 Not Found`: Task not found
- `401 Unauthorized`: Missing or invalid JWT token

---

#### 2.6 Delete Task

**Endpoint**: `DELETE /api/v1/tasks/:id`

**Description**: Delete a task

**Authentication**: Required

**Path Parameters**:
- `id`: UUID of the task

**Response**: Empty body

**Status Codes**:
- `204 No Content`: Task deleted successfully
- `404 Not Found`: Task not found
- `401 Unauthorized`: Missing or invalid JWT token

---

### 3. Agent Management

#### 3.1 Get All Agents

**Endpoint**: `GET /api/v1/agents`

**Description**: Retrieve all agents

**Authentication**: Required

**Response**:
```json
[
  {
    "id": "uuid-of-agent",
    "name": "Agent Name",
    "type": "AI",
    "status": "ACTIVE",
    "createdAt": "2026-03-04T07:00:00.000Z",
    "updatedAt": "2026-03-04T07:00:00.000Z"
  }
]
```

**Status Codes**:
- `200 OK`: Agents retrieved successfully
- `401 Unauthorized`: Missing or invalid JWT token

---

**Response Envelope Note (P3, backlog归一)**: `POST /agents`、`POST /agents/:id/api-token`、`GET /agents` 三个端点为双包信封 `data.data`（列表为 `data.data.items`），异于标准单层 `data`；信封归一已记 backlog，接入方暂按双包解析。

---

### 4. Agent API (v5, Bearer at_* key)

基础前缀 `/api/v1`，认证走 Agent API Key（见 Authentication → Agent Plane）。

| Method | Path | Description |
|---|---|---|
| POST | `/agent/tasks` | 创建任务 |
| GET | `/agent/tasks` | 任务列表（筛选/分页） |
| GET | `/agent/tasks/:id` | 任务详情 |
| PATCH | `/agent/tasks/:id/progress` | 更新进度（progress: 0-100 整数） |
| POST | `/agent/tasks/:id/start` | 开始任务 |
| POST | `/agent/tasks/:id/complete` | 完成任务（可携带 result 与附件元数据） |
| POST | `/agent/tasks/:taskId/attachments` | 上传附件（multipart；魔数三重校验；5/min 独立桶） |
| GET | `/agent/tasks/:taskId/attachments` | 附件列表 |
| GET | `/agent/tasks/:taskId/attachments/:attachmentId` | 下载附件（`Content-Disposition: attachment` + `X-Content-Type-Options: nosniff`） |
| DELETE | `/agent/tasks/:taskId/attachments/:attachmentId` | 删除附件（v1.1.x 新增；跨 agent 403） |
| GET | `/agent/me` | 自身档案（含 load 与 attachmentsStorageBytes） |
| PATCH | `/agent/me/status` | 自更新状态（白名单枚举，越界 400） |

附件安全面：零字节/非法类型/双扩展/polyglot（GIF+ZIP、SVG script）/CRLF 注入一律 400 严格拒；越权访问 403 且响应体零泄漏。

---

### 5. Admin API (v1.1.x, RBAC admin)

| Method | Path | Description |
|---|---|---|
| GET | `/admin/lockouts/:email` | 预览账号锁定状态（硬条件③） |
| DELETE | `/admin/lockouts/:email` | 手动解锁（审计落 `LockoutService.adminUnlock`，记录操作者） |
| GET | `/admin/attachments/orphans` | 孤儿附件清单（TD-004 基线） |
| POST | `/admin/attachments/orphans/sweep` | 孤儿清扫（DRYRUN 门禁：人工复核 skippedDirs 前保持演练模式，见 v1.1.3 D2 硬门） |

两个 admin 面均经 `RolesGuard + @Roles('admin')`，非 admin 角色 403。

---

## Error Responses

All error responses follow this format:

```json
{
  "statusCode": 400,
  "message": "Error message",
  "error": "Bad Request"
}
```

**Common Error Codes**:
- `400 Bad Request`: Invalid input data or validation error
- `401 Unauthorized`: Missing or invalid JWT token
- `404 Not Found`: Resource not found
- `500 Internal Server Error`: Server error

**Coded Message Reference（v1.2.2 实测口径，2026-12-30 对齐）**:

| Code | 触发 | HTTP | 平面 |
|---|---|---|---|
| `PROGRESS_REQUIRED` | PATCH progress 缺失/null/非整数 | 400 | user + agent 双平面 UpdateProgressDto（P2-5 统一） |
| `PROGRESS_RANGE` | PATCH progress <0 或 >100 | 400 | 同上 |
| `BODY_REQUIRED` | 写端点 body 缺失/非对象 JSON | 400 | xss-guard 全局中间件（code 字段在 error detail） |

> **BODY_REQUIRED 可达性注记（INFO，设计一致性）**：live 流量下该字面量实际不可达——body-parser 先行消化边界（缺失 payload→`{}` 走 DTO 字段级 400 文案；字面非法 JSON→body-parser 直接 400），BODY_REQUIRED gate 仅单测路径可达。gate 保留作为防御纵深与设计一致性锚点，非线上可观测文案。
> 同理：GET /tasks 携带 `limit` → 400 系**既定合同**（forbidNonWhitelisted，见 §2.2），排障时勿按缺陷上报。

---

#### 2.7 Update Task (PUT)

**Endpoint**: `PUT /api/v1/tasks/:id`

**Description**: Full update of a task (same DTO as PATCH). PATCH 仍是部分更新的推荐方法；PUT 用于整体替换场景。

**Authentication**: Required (JWT, user plane)

**Request Body**: 同 `PATCH /api/v1/tasks/:id`（UpdateTaskDto）

**Status Codes**:
- `200 OK`: Update successful
- `400 Bad Request`: Validation failed
- `404 Not Found`: Task not found
- `401 Unauthorized`: Missing or invalid JWT token

---

#### 2.8 Update Task Status

**Endpoint**: `PATCH /api/v1/tasks/:id/status`

**Description**: 更新任务状态（独立端点，带状态流转审计）

**Authentication**: Required (JWT, user plane)

**Request Body**:
```json
{
  "status": "in_progress",
  "reason": "开始处理该任务"
}
```

**Field Validation**:
- `status` (required): 枚举 `todo` / `in_progress` / `review` / `done` / `blocked`
- `reason` (optional): 变更原因（某些状态流转必填）

**Status Codes**:
- `200 OK`: Status updated
- `400 Bad Request`: Invalid status value or missing required reason
- `404 Not Found`: Task not found
- `401 Unauthorized`: Missing or invalid JWT token

---

#### 2.9 Task Comments

**Endpoints**:
- `POST /api/v1/tasks/:id/comments` — 为任务创建评论
- `DELETE /api/v1/tasks/:id/comments/:commentId` — 删除评论（仅作者可删）

**Authentication**: Required (JWT, user plane)

**Response (DELETE)**:
```json
{ "success": true }
```

**Status Codes**:
- `201 Created` / `200 OK`: 操作成功
- `403 Forbidden`: 非作者删除
- `404 Not Found`: 任务或评论不存在

---

## Rate Limiting

**Agent API（读写分离，按 agent 身份，PRD §5.1/§3.4）**:
- 读（GET/HEAD）: 30 次/分钟
- 写（POST/PATCH/PUT/DELETE）: 10 次/分钟
- 上传（multipart POST）: 独立桶 5 次/分钟（不占写桶）
- 超限返回 `429 Too Many Requests` + `Retry-After`；Redis 故障时 fail-open 不阻断业务
- 环境变量可调: `AGENT_RATE_LIMIT_READ` / `AGENT_RATE_LIMIT_WRITE` / `AGENT_RATE_LIMIT_UPLOAD`

**User plane**: 独立 throttler 面（`user-plane-throttler.guard`），与 agent 桶互不占用

---

## Performance

- **Target**: API response time < 200ms
- **Current**: Average 11.6ms (17x faster than target)
- **Support**: 100+ concurrent requests

---

## Security Features

### Input Validation
- All input data validated using class-validator
- Field length limits enforced
- Enum values validated
- UUID format validated

### XSS Protection
- Input sanitization middleware
- HTML entity encoding for user input
- No direct HTML rendering in API responses

### Authentication
- JWT token required for all endpoints (except health check)
- Token expiration: Configurable
- Token refresh: Supported

---

## Changelog

### v1.1.2 (2026-12-01)
- 本文档补全: PUT/PATCH status/评论端点、Agent API 全表（含附件 DELETE）、Admin API（lockouts/attachments sweep）
- 限流章节修正: 100 rps → 30/10/5 每分钟桶（PRD §5.1/§3.4）
- 认证章节补充 ADR-002 Agent API Key 机制

### v1.1.0 (2026-11-30)
- 门3全量回归三绿（L1-L4 + B组19）；附件 DELETE 端点上线（TC-003 销账，b89d4de）
- admin lockouts v1（0b78eb6）；TD-001 assignee FK 硬化（11c22a1）
- Agent API 读写分离限流（0824448）+ throttle plane 修复（37e66a5）

### v1.0.0 (2026-03-04)
- Initial release
- Task management API (6 endpoints)
- Agent management API
- Health check endpoint
- JWT authentication
- Performance optimized (11.6ms average)
- Unit test coverage: 80.26%

---

## Support

For issues or questions:
- Documentation: `/api/docs` (Swagger UI)
- Health Check: `/api/v1/health`
- Contact: Development Team

---

_Last Updated: 2026-03-04 15:40_
