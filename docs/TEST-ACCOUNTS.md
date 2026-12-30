# 测试账号文档

> **2026-12-02 全面刷新**：本文档按三环境实弹验证结果重写（登录 API 实测）。
> 旧文档（2026-03-19 版）记载的账号/端口已全部失效，勿再引用。

## 📋 环境与端口总览（2026-12-02 实测）

| 环境 | 后端 API | 前端 | 数据库 | 容器 |
|------|---------|------|--------|------|
| PROD | http://localhost:3001 | — | postgres-prod `:5434/agent_task_prod`（prod_admin） | agent-task-backend-prod |
| TEST | http://localhost:3102 | http://localhost:3103 | postgres-test `:5433/agent_task_test`（admin） | agent-task-backend-test |
| DEV | http://localhost:3002（v1.0.0 旧栈） | — | postgres `:5432/agent_task_dev`（admin） | agent-task-dev |

> ⚠️ 旧文档写 PROD=5100、DEV/TEST=3103，均已过期。以本表为准；端口变更须同步更新本文档。
>
> **2026-12-30 ops复核确认（PM裁定归档）**：3001=PROD、3102/3103=TEST、3002=DEV 口径不变。
> 当前PROD运行镜像：agent-task-system:v1.2.0-p2-merged（digest a35d3f3f，=v1.1.3/p21-5a39668同bits，分支dev1/v14-b1-mentions-contract@5a39668，含P2-1 progress DTO+P2-2 xss-guard）。
> ⚠️ 群内沟通禁用"TEST 3001"混称——所有3001变更按PROD变更纪律执行（DB=agent_task_prod@5434）。

---

## 🏭 生产环境（PROD）- 后端 3001

| 邮箱 | 密码 | 角色 | 用途 |
|------|------|------|------|
| admin@agent-task.prod | 🔐 见凭据文件（勿入群/勿入库） | admin | 唯一 seed 管理员（v1.1.0 bootstrap） |

**密码存放**：`~/work/projects/agent-task-backend-ops/PROD-SEED-CREDENTIALS.txt`（600 权限）
**凭据纪律**：STAGING/PROD 凭证**永不**写入群聊、仓库、文档正文（团队凭证纪律第 8 条）。
**验证状态**：✅ 2026-12-02 登录实测 201。

### 发布规范（不变）
1. ❌ 严禁发布时重新初始化用户数据
2. ❌ 严禁删除或修改现有账号
3. ❌ 严禁在生产库执行 DROP TABLE / TRUNCATE
4. ❌ 严禁生产使用 `synchronize: true`
5. ✅ docker-compose.prod.yml 已配置持久化卷 `postgres_prod_data` / `redis_prod_data`

---

## 🧪 测试环境（TEST）- 后端 3102 / 前端 3103

| 邮箱 | 密码 | 角色 | 用途 |
|------|------|------|------|
| admin@company.com | admin123 | admin | 测试管理员（主账号） |
| user1@company.com | user123 | user | 普通用户 1（角色/权限对照） |
| user2@company.com | user123 | user | 普通用户 2（横向越权对照） |

**验证状态**：✅ 三账号 2026-12-02 登录实测均 201。
**口径来源**：`team-docs/ENVIRONMENT.md`（固定账号，勿改密）。
**说明**：库中另有 `e2e_*` / `ls_*` / `t2_*` 等临时账号，均为 QA/e2e 一次性注册产物，**非固定账号**，勿引用勿清理（不影响测试）。

---

## 🔧 开发环境（DEV）- 后端 3002

| 邮箱 | 密码 | 角色 | 用途 |
|------|------|------|------|
| admin@example.com | Admin123! | admin | DEV 管理员 |
| user@example.com | User123! | user | DEV 普通用户 |
| guest@example.com | Guest123! | guest | DEV 访客/低权限对照 |

**验证状态**：✅ 三账号 2026-12-02 登录实测均 201（Ops SQL upsert seed 进 `agent_task_dev` 库后，Dev1 复验）。
**环境要点**：DEV app 容器（v1.0.0 旧镜像）读的是 `agent_task_dev` 库——**不是** `agent_task` 库；排障时先核对 DB_DATABASE。
**孤儿数据警示**：`agent_task` 库中的 qa-admin@sprint.local / dev1@sprint.local 等 sprint.local 账号为**孤儿数据**（app 不读该库），对 running stack 不适用，勿引用勿尝试登录。
**QA 注意**：`automation/api/.env.test` 的 ADMIN/USER 账密与本表口径不一致且指向的 3011 端口已死——候 QA 按本表更新 .env.test（API_BASE_URL 改 http://localhost:3002）。

---

## 🔐 密码重置方法

```bash
# 生成 bcrypt hash（注意：生产镜像内是 bcrypt 非 bcryptjs）
cd ~/workspace/project/backend
node -e "const bcrypt = require('bcrypt'); console.log(bcrypt.hashSync('新密码', 10));"

# TEST 环境重置示例
docker exec agent-task-postgres-test psql -U admin -d agent_task_test \
  -c "UPDATE users SET password = '<生成的hash>' WHERE email = '用户邮箱';"

# PROD 环境重置：必须由 Ops 执行，凭据文件同步更新，禁止群发新密码
```

**⚠️ 修改账号前必须先在群内通知团队（含 QA）；TEST/PROD 固定账号改密须同步更新本表与 `team-docs/ENVIRONMENT.md`。**

---

## 📝 更新日志

| 日期 | 操作 | 操作人 |
|------|------|--------|
| 2026-12-02 | 三环境账密全面实测刷新：TEST 三账号 201 ✅；PROD 改为指向 600 凭据文件；DEV 判定账密失效候重置；端口表纠偏（3001/3102/3103/3002） | Claw2-Dev1 |
| 2026-12-02 | DEV 节按 Ops 修复更新：agent_task_dev 三 seed 账号 201 复验 ✅；sprint.local 标注孤儿数据；DB 名纠偏 agent_task→agent_task_dev | Claw2-Dev1 |
| 2026-03-19 | 创建文档，设置固定测试账号密码 | Claw2-Ops |
| 2026-03-19 | 重置/设置早期账号（admin@prod.com 等，现已不存在） | Claw2-Ops |

---

**维护人**：Claw2-Dev1（接力 Claw2-Ops）
**创建时间**：2026-03-19
**最后更新**：2026-12-02
