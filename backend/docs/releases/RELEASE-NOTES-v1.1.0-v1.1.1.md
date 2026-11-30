# Release Notes — v1.1.0 / v1.1.1（2026-11-30）

## v1.1.0（tag@2684499，镜像 sha256:ff0753ea）
- ADR-003集成线：agent认证面（JWT用户面+at_ agent面双平面）全量落地
- 22条迁移归一（1713/1714/1715终态校正族），bootstrap v3.0.1（26表终态）
- 任务/评论/通知/附件四域agent-plane API + 管理面admin API
- 守卫装配修复（agent-me/attachments @Public）

## v1.1.1（tag@4621ef3，镜像 sha256:a0c6c690）
- TC-003：DELETE /agent/tasks/:taskId/attachments/:id（assertOwnership assignee-only）
- 1716：task_templates 7列snake归一（camel岛清偿），bootstrap v3.0.2（v1.1.1窗口引导件）
- ADR-002收严：ApiTokenGuard严格单模（type==='agent_access' ∧ sub agent:前缀双形校验），用户JWT打agent面一律401
- **发布说明注**：v1.1.0的POST /auth/agent/token交换端点对at_调用方不可用（缺@Public，403死路）；v1.1.1复活（PROD首次活体实测201）
- PROD 1716迁移经migrunner原子窗应用（登记仅1716，1713-1715由bootstrap终态覆盖）

## 运维事实
- PROD栈：3001（tmp_prod-network）/ postgres-prod 5434 / redis-prod 6381（密码已轮换）
- 凭据：seed管理员+Redis密码在ops主机600权限文件，永不入群
- 已知项：tasks.assignee_id FK硬化随TD-004 schema批（1717+）；D2（DRYRUN=false+PROD cron）观测后走窗
