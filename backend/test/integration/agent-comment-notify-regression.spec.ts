import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { closeApp } from '../helpers/app-teardown';

/**
 * P2-6 (PM令 2026-12-30 04:33/04:49) — 迁移对账两路径的回归锁定：
 *   ① agent token 自建任务发评论 → 201（Bug08Relax: comments.author FK→users已放宽，
 *      author_id=agents.id 一等身份落库）
 *   ② 评论事件 → notifications 落库（DualRecipient 双列写路径：user域收/发件
 *      recipient_user_id + sender_user_id，type=comment_added）
 *   ③ 403权限边界负例（agent B 评论 agent A 任务 → 403 只能对自己的任务添加评论）
 *
 * 附④ agent作者在user任务评论 → 201 + 通知落库 sender_agent_id=agent
 * （P2-7修复翻转，2026-12-30 PM令落地）：NotificationService新增resolveSenderColumns
 * 双域解析——authorId∈users.id→sender_user_id，∈agents.id→sender_agent_id；
 * 此前恒写senderUserId致agent UUID撞FK_notif_sender_user静默丢通知（已修）。
 * comment.service同步收敛：通知失败改结构化NOTIFY_FAIL日志（禁无声）。
 *
 * 自清理: 全部靶数据 title/name 带 p26-spec- 前缀，afterAll 软删（PM靶数据纪律）。
 */
describe('P2-6 agent评论/通知双路径回归（迁移对账验收锁定）', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  const runId = Date.now();
  const PREFIX = `p26-spec-${runId}`;

  let u1Token: string; let u1Id: string;
  let u2Token: string; let u2Id: string;
  let adminToken: string;
  let agentAId: string; let agentAToken: string;
  let agentBId: string; let agentBToken: string;

  const j = (res: request.Response) => res.body;

  beforeAll(async () => {
    process.env.DB_PORT = '5433';
    process.env.DB_DATABASE = 'agent_task_test';

    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    dataSource = app.get(DataSource);

    // --- 用户注册 ---
    const reg = async (tag: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email: `${PREFIX}-${tag}@sprint.local`, password: 'Test123!@#', name: `P2-6 ${tag}` })
        .expect(201);
      return j(res).data;
    };
    const u1 = await reg('u1');
    const u2 = await reg('u2');
    u1Id = u1.user.id; u2Id = u2.user.id;
    u1Token = u1.accessToken; u2Token = u2.accessToken;

    // --- u1 提权 admin（agent 创建需admin角色；JWT携带role，提权后重登） ---
    await dataSource.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [u1Id]);
    const relogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: `${PREFIX}-u1@sprint.local`, password: 'Test123!@#' })
      .expect(201);
    adminToken = j(relogin).data.accessToken;

    // --- 创建 agent A/B + 铸 7d api-token ---
    const createAgent = async (name: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/agents')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name, type: 'DEVELOPER' })
        .expect(201);
      const agentId = j(res).data.id;
      const tok = await request(app.getHttpServer())
        .post(`/api/v1/agents/${agentId}/api-token`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ expiresInDays: 7 })
        .expect(201);
      const token = j(tok).data.token ?? j(tok).data.apiToken ?? j(tok).data.accessToken;
      expect(token).toBeTruthy();
      return { agentId, token };
    };
    const a = await createAgent(`${PREFIX}-agent-a`);
    const b = await createAgent(`${PREFIX}-agent-b`);
    agentAId = a.agentId; agentAToken = a.token;
    agentBId = b.agentId; agentBToken = b.token;
  });

  afterAll(async () => {
    // PM靶数据纪律: 软删自清零残留
    await dataSource.query(`UPDATE tasks SET deleted_at = now() WHERE title LIKE '${PREFIX}%'`);
    await dataSource.query(`UPDATE agents SET deleted_at = now() WHERE name LIKE '${PREFIX}%'`);
    await closeApp(app);
  });

  it('① agent token自建任务→201，agent发评论→201且author_id=agentA落库（Bug08Relax锁定）', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/agent/tasks')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ title: `${PREFIX}-agent-task`, priority: 'high', progress: 0 })
      .expect(201);
    // agent平面envelope为双层包裹（data.data），兼容单层取法
    const taskId = j(createRes).data?.data?.id ?? j(createRes).data?.id;
    expect(taskId).toBeTruthy();

    const cRes = await request(app.getHttpServer())
      .post(`/api/v1/agent/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ content: `${PREFIX} agent-a self comment` })
      .expect(201);
    const cId = j(cRes).data?.data?.id ?? j(cRes).data?.id;
    expect(cId).toBeTruthy();

    const rows = await dataSource.query(
      `SELECT author_id FROM comments WHERE id = $1`, [cId],
    );
    expect(rows[0].author_id).toBe(agentAId);
  });

  it('② 用户创建任务+用户评论→COMMENT_ADDED通知落库（DualRecipient user域写路径锁定）', async () => {
    const t = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${u1Token}`)
      .send({ title: `${PREFIX}-uu-task`, assigneeId: u2Id, progress: 0 })
      .expect(201);
    const taskId = j(t).data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${u2Token}`)
      .send({ content: `${PREFIX} u2 comment on u1 task` })
      .expect(201);

    const rows = await dataSource.query(
      `SELECT recipient_user_id, sender_user_id, type FROM notifications WHERE related_task_id = $1`,
      [taskId],
    );
    expect(rows.length).toBe(1);
    expect(rows[0].recipient_user_id).toBe(u1Id);
    expect(rows[0].sender_user_id).toBe(u2Id);
    expect(rows[0].type).toBe('comment_added');
  });

  it('③ 403权限边界负例: agentB评论agentA任务→403只能对自己的任务添加评论', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/agent/tasks')
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ title: `${PREFIX}-a403-task`, priority: 'medium', progress: 0 })
      .expect(201);
    const taskId = j(createRes).data?.data?.id ?? j(createRes).data?.id;

    const res = await request(app.getHttpServer())
      .post(`/api/v1/agent/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${agentBToken}`)
      .send({ content: `${PREFIX} agent-b cross comment` })
      .expect(403);
    expect(JSON.stringify(j(res))).toContain('只能对自己的任务添加评论');
  });

  it('④ P2-7翻转: agent作者评论user任务→201+通知落库sender_agent_id（DualRecipient全口径）', async () => {
    const t = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${u1Token}`)
      .send({ title: `${PREFIX}-ua-task`, assigneeId: agentAId, progress: 0 })
      .expect(201);
    const taskId = j(t).data.id;

    // agentA为assignee，评论user任务：Bug08Relax后201合法
    const c = await request(app.getHttpServer())
      .post(`/api/v1/agent/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${agentAToken}`)
      .send({ content: `${PREFIX} agent-a on user task` })
      .expect(201);
    const cId = j(c).data?.data?.id ?? j(c).data?.id;
    const cRows = await dataSource.query(`SELECT author_id FROM comments WHERE id = $1`, [cId]);
    expect(cRows[0].author_id).toBe(agentAId);

    // P2-7修复: sender双域解析，agent作者→sender_agent_id（不再撞FK_notif_sender_user）
    const nRows = await dataSource.query(
      `SELECT recipient_user_id, sender_agent_id, sender_user_id, type
         FROM notifications WHERE related_task_id = $1`,
      [taskId],
    );
    expect(nRows.length).toBeGreaterThanOrEqual(1);
    expect(nRows[0].recipient_user_id).toBe(u1Id);
    expect(nRows[0].sender_agent_id).toBe(agentAId);
    expect(nRows[0].sender_user_id).toBeNull();
    expect(nRows[0].type).toBe('comment_added');
  });
});
