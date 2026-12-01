# Agent Task System - API Documentation

## Overview

This document describes the REST API endpoints for the Agent Task Management System.

**Base URL**: `/api/v1`

**Authentication**: JWT Bearer Token (except health check endpoint)

---

## Endpoints

### Health Check

#### GET /api/v1/health

Health check endpoint (public, no authentication required).

**Response**:
```json
{
  "status": "success",
  "statusCode": 200,
  "data": {
    "status": "ok",
    "uptime": 300,
    "version": "3.0.0"
  }
}
```

---

## Task API

### 1. Create Task

#### POST /api/v1/tasks

Create a new task.

**Headers**:
```
Authorization: Bearer <JWT_TOKEN>
Content-Type: application/json
```

**Request Body**:
```json
{
  "title": "Task title",
  "description": "Task description (optional)",
  "priority": "medium",
  "status": "pending",
  "dueDate": "2026-12-31T23:59:59Z (optional, ISO 8601 format)",
  "assigneeId": "user-uuid (optional)",
  "parentId": "parent-task-uuid (optional)",
  "progress": 0
}
```

**Important**: Use `dueDate` (not `deadline`) for task due dates. The field accepts ISO 8601 datetime format.

**Note**: The `progress` field is set to `0` by default upon task creation. To update progress after creation, use the dedicated endpoint `PATCH /api/v1/tasks/:id/progress`.

**Response** (201 Created):
```json
{
  "success": true,
  "statusCode": 201,
  "data": {
    "id": "task-uuid",
    "title": "Task title",
    "description": "Task description",
    "priority": "medium",
    "status": "pending",
    "progress": 0,
    "assigneeId": null,
    "created_at": "2026-03-04T10:00:00Z",
    "updated_at": "2026-03-04T10:00:00Z"
  }
}
```

---

### 2. List Tasks

#### GET /api/v1/tasks

Retrieve a list of tasks with optional filtering and pagination.

**Headers**:
```
Authorization: Bearer <JWT_TOKEN>
```

**Query Parameters**:
| Parameter | Type | Description |
|-----------|------|-------------|
| `status` | string | Filter by status (pending, in_progress, completed, cancelled) |
| `priority` | string | Filter by priority (low, medium, high, urgent) |
| `assigneeId` | string | Filter by assignee ID |
| `page` | number | Page number (default: 1) |
| `limit` | number | Items per page (default: 10, max: 100) |

**Response** (200 OK):
```json
{
  "success": true,
  "statusCode": 200,
  "data": [
    {
      "id": "task-uuid",
      "title": "Task title",
      "description": "Task description",
      "priority": "medium",
      "status": "pending",
      "progress": 0,
      "assigneeId": null,
      "created_at": "2026-03-04T10:00:00Z",
      "updated_at": "2026-03-04T10:00:00Z"
    }
  ],
  "meta": {
    "total": 100,
    "page": 1,
    "limit": 10,
    "totalPages": 10
  }
}
```

---

### 3. Get Single Task

#### GET /api/v1/tasks/:id

Retrieve a single task by ID.

**Headers**:
```
Authorization: Bearer <JWT_TOKEN>
```

**Path Parameters**:
| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | string | Task UUID |

**Response** (200 OK):
```json
{
  "success": true,
  "statusCode": 200,
  "data": {
    "id": "task-uuid",
    "title": "Task title",
    "description": "Task description",
    "priority": "medium",
    "status": "pending",
    "progress": 0,
    "assigneeId": null,
    "created_at": "2026-03-04T10:00:00Z",
    "updated_at": "2026-03-04T10:00:00Z"
  }
}
```

---

### 4. Update Task

#### PATCH /api/v1/tasks/:id

Update task properties (except progress).

**Headers**:
```
Authorization: Bearer <JWT_TOKEN>
Content-Type: application/json
```

**Path Parameters**:
| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | string | Task UUID |

**Request Body**:
```json
{
  "title": "Updated title",
  "description": "Updated description",
  "priority": "high",
  "status": "in_progress",
  "assigneeId": "agent-uuid"
}
```

**Response** (200 OK):
```json
{
  "success": true,
  "statusCode": 200,
  "data": {
    "id": "task-uuid",
    "title": "Updated title",
    "description": "Updated description",
    "priority": "high",
    "status": "in_progress",
    "progress": 0,
    "assigneeId": "agent-uuid",
    "created_at": "2026-03-04T10:00:00Z",
    "updated_at": "2026-03-04T11:00:00Z"
  }
}
```

---

### 5. Update Task Progress (Dedicated Endpoint)

#### PATCH /api/v1/tasks/:id/progress

**Recommended**: Use this dedicated endpoint to update task progress.

This endpoint is specifically designed for updating the progress field of a task. The progress value represents the completion percentage of the task.

**Headers**:
```
Authorization: Bearer <JWT_TOKEN>
Content-Type: application/json
```

**Path Parameters**:
| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | string | Task UUID |

**Request Body**:
```json
{
  "progress": 50
}
```

**Validation Rules**:
- `progress` must be an integer
- Minimum value: `0`
- Maximum value: `100`

**Response** (200 OK):
```json
{
  "success": true,
  "statusCode": 200,
  "data": {
    "id": "task-uuid",
    "progress": 50,
    "updated_at": "2026-03-04T11:30:00Z"
  }
}
```

**Usage Examples**:

```bash
# Update progress to 25%
curl -X PATCH http://localhost:3001/api/v1/tasks/{task-id}/progress \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"progress": 25}'

# Update progress to 100% (completed)
curl -X PATCH http://localhost:3001/api/v1/tasks/{task-id}/progress \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"progress": 100}'
```

**Design Note**: 
- Task creation sets `progress` to `0` by default
- Use this dedicated endpoint to update progress after task creation
- This design separates progress tracking from general task updates for better control

---

### 6. Delete Task

#### DELETE /api/v1/tasks/:id

Delete a task by ID.

**Headers**:
```
Authorization: Bearer <JWT_TOKEN>
```

**Path Parameters**:
| Parameter | Type | Description |
|-----------|------|-------------|
| `id` | string | Task UUID |

**Response** (200 OK):
```json
{
  "success": true,
  "statusCode": 200,
  "data": null
}
```

---

## Agents API (Admin)

> **TD-005 信封单层契约** (2026-12-02 起)：本域所有成功响应载荷直接位于 `data` 一层（`resp.data.data === undefined`），错误走统一错误体（真实 HTTP 状态码，无 200 包错）。全局 envelope：`{success, statusCode, message, data, timestamp}`。

> **A8 附录A补充** (2026-12-02)：`GET /api/v1/admin/agents`（admin 兼容端点，仅 JwtAuthGuard 无角色闸，全认证用户可达）同批撕手工包——载荷同样单层位于 `data`，与 agents 域单一契约收敛，无双 unwrap 例外。

**鉴权**：JWT Bearer + admin 角色（`RolesGuard`）。

### 1. List Agents

#### GET /api/v1/agents

**Response**:
```json
{
  "success": true,
  "statusCode": 200,
  "message": "Success",
  "data": {
    "items": [ { "id": "...", "name": "...", "type": "DEVELOPER", "status": "ONLINE", "...": "..." } ],
    "total": 1
  },
  "timestamp": "..."
}
```

### 2. Get Agent

#### GET /api/v1/agents/:id

`data` = Agent 单体对象（单层，无嵌套）。

### 3. Create Agent

#### POST /api/v1/agents

**Request body**（DTO 白名单字段，多余字段 400）:
```json
{ "name": "agent-1", "type": "DEVELOPER", "maxConcurrentTasks": 5 }
```

`data` = 创建后的 Agent 对象。`AgentType` 枚举：DEVELOPER/DESIGNER/QA/ARCHITECT/PM/DEVOPS。

### 4. Update Agent

#### PUT /api/v1/agents/:id

**Request body**：CreateAgentDto 的 Partial + `status?: ONLINE|OFFLINE|BUSY`。`data` = 更新后的 Agent 对象。

### 5. Generate API Token

#### POST /api/v1/agents/:id/api-token

**Request body**: `{ "expiresInDays": 7 | 30 | 90 }`（可省略=默认档）

**Success `data`**:
```json
{ "token": "at_...", "keyId": "...", "expiresAt": "..." }
```
明文 Token 仅此一次显示。

**错误契约（TD-005 A2 归一）**：`expiresInDays` 非离散档 → **HTTP 400** + 统一错误体（`success:false`），不再返回 200 包错。

### 6. Revoke API Token

#### DELETE /api/v1/agents/:id/api-token

返回 200，`data` = `{ "message": "API Token revoked successfully" }`。

### 7. Regenerate API Token

#### POST /api/v1/agents/:id/api-token/regenerate

同 Generate（含同一 400 错误契约），`data` = 新 `{token, keyId, expiresAt}`。

### 契约变更说明

- **2026-12-02 (TD-005)**：agents 域 7 路由由手工双层包装（`data.data`）改为单层（载荷直接在 `data`）；token 生成/再生成的非法 `expiresInDays` 由 200 包错改为真实 400。**前端消费方需同步删内层 unwrap（TD-005 B 件，同 cut 原子部署）。**
- **观察清单（范围外，v1.3 决策项）**：agent-api 面 15 处 + attachments 5 处 + admin 1 处 + auth 4 处 + task 1 处仍为手工包装扩展面。agent-api 面是外部 API token 消费者契约，撕包 = breaking change，需契约版本化或下线通知后独立决策。

---

## Error Responses

### 400 Bad Request
```json
{
  "success": false,
  "statusCode": 400,
  "message": "Validation error details"
}
```

### 401 Unauthorized
```json
{
  "success": false,
  "statusCode": 401,
  "message": "Unauthorized"
}
```

### 404 Not Found
```json
{
  "success": false,
  "statusCode": 404,
  "message": "Task not found"
}
```

### 500 Internal Server Error
```json
{
  "success": false,
  "statusCode": 500,
  "message": "Internal server error"
}
```

---

## Data Types

### Task Object
| Field | Type | Description |
|-------|------|-------------|
| `id` | string (UUID) | Unique task identifier |
| `title` | string | Task title |
| `description` | string | Task description |
| `priority` | string | Priority level: low, medium, high, urgent |
| `status` | string | Status: pending, in_progress, completed, cancelled |
| `progress` | number | Progress percentage: 0-100 |
| `assigneeId` | string (UUID) | Assigned user ID |
| `created_at` | string (ISO 8601) | Creation timestamp |
| `updated_at` | string (ISO 8601) | Last update timestamp |

---

## Performance

- Average API response time: **11.6ms** (target: <200ms)
- Performance verified: **17x faster than target**

---

## Version

- API Version: **v1**
- Service Version: **3.0.0**
- Last Updated: 2026-03-04
