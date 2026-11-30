# Agent API 认证与限流 (V5 Sprint 1/2)

> 代码基线: `feature/v5-sprint1-agent-auth@ 1ec2b57` (部署镜像 v1.0.9)
> 架构依据: ADR-002 (Agent Token 认证) + PRD v5.0 §4.1.1/§5.1/§5.2

## 认证模型

### Token 格式
```
at_<keyId 8位>_<secret 32字节Base64URL(43字符)>
```
- 仅存 SHA-256 哈希（`api_token_hash` 唯一索引，O(1) 查询 <5ms），明文**仅创建时展示一次**
- `token_key_id` 唯一索引支持从 token 前缀快速定位记录
- 默认有效期 365 天（较 PRD"永久"更保守，swagger 已注明）

### 双平面路由
| 平面 | 路由前缀 | 凭证 | 守卫链 |
|------|---------|------|--------|
| Agent API | `/api/v1/agent/*` | `at_` Token 或 agent 交换 JWT | ApiTokenGuard → PermissionsGuard → AgentRateLimitGuard |
| 用户/管理 API | `/api/v1/*`（其余） | 用户 JWT | JwtAuthGuard → RolesGuard/PermissionsGuard |

### 跨平面语义（403 而非 401）
- `at_` Token 打用户/管理平面 → **403**（有效凭证类型，错误平面）
- `agent_access` 短 JWT 打用户/管理平面 → **403**（仅限 Agent API 平面使用）
- Agent 打管理面 `/agents*` 全端点 → **403**（RolesGuard admin-only）

### 生命周期
- **撤销 (revoke)**: 哈希清空 + 缓存 DEL → 立即失效（无 TTL 窗口期）
- **重生成 (regenerate)**: 旧 Token 立即失效 + 旧缓存 DEL，新明文一次性返回
- **缓存**: Redis TTL 90s（`v5:agent_token:<sha256>`），Redis 不可用自动降级 DB 校验（认证不阻断）
- **lastApiAccessAt**: 首次使用写入，此后每 5 分钟/50 次请求节流更新

### 所有权校验（BUG-V5-02 修复后语义）
`/agent/tasks/{id}` 全路由组（详情/进度/开始/完成/评论读/评论写）：
- 操作他人任务 → **HTTP 403**，响应体不含任务数据
- 列表接口仅返回 `assigneeId = 自己` 的任务

## 限流 (PRD §5.1)

| 类型 | 方法 | 配额 | 超限 |
|------|------|------|------|
| 读 | GET / HEAD | 30 次/分钟/Agent | 429 + `Retry-After` |
| 写 | POST / PATCH / PUT / DELETE | 10 次/分钟/Agent | 429 + `Retry-After` |

- 按 Agent 身份计数（`v5:rl:{read|write}:agent:{id}`），未认证请求按 IP
- 固定 60s 窗口，Redis INCR+EXPIRE；读写桶相互独立
- **fail-open**: Redis 异常时放行（可用性优先）
- 环境变量覆盖: `AGENT_RATE_LIMIT_READ` / `AGENT_RATE_LIMIT_WRITE`（默认 30/10）

## 常见错误码
| 状态 | 场景 |
|------|------|
| 401 | Token 无效/过期/已撤销 |
| 403 | 跨平面访问 / 非本人任务 / 非admin操作管理面 |
| 429 | 限流超限（响应含 `Retry-After` 秒数） |

## 测试覆盖
- 认证/守卫/缓存: 37+6 用例（guard 100%、service 98.7% 行覆盖）
- 所有权回归: 8 用例（BUG-V5-02）
- 限流: 11 用例（配额边界/桶隔离/键策略/Retry-After/fail-open）
