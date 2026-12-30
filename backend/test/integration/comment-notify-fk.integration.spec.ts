import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppModule } from '../../src/app.module';
import { Notification } from '../../src/modules/notification/entities/notification.entity';
import { NotificationType } from '../../src/modules/notification/entities/notification.entity';
import { Task } from '../../src/modules/task/entities/task.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { closeApp } from '../helpers/app-teardown';

/**
 * BUG-2026-12-04-02 集成断言（真库FK层，v1.0.9.3批激活）。
 *
 * 缺陷链：notifications.recipient_id/sender_id FK→agents(id)，评论通知链
 * 传入users表ID → FK violation 被 comment.service try/catch 吞 → 通知结构性不可达。
 * 纯mock单测（notification-relations-lock.spec.ts 3锁）触不到真FK——本spec用
 * TEST库(5433/agent_task_test)走全链补位。
 *
 * ✅ v1.0.9.3已激活：架构终裁C方案（双收件列+XOR CHECK）已落地migration
 *    1000000000001-NotificationDualRecipient；含XOR双负例（真实FK/CHECK层，非mock）。
 */
describe('Comment notification FK chain (BUG-2026-12-04-02, v1.0.9.3)', () => {
  let app: INestApplication;
  let creatorToken: string;
  let commenterToken: string;
  let creatorUserId: string;
  let taskId: string;
  const runId = Date.now();

  beforeAll(async () => {
    process.env.DB_PORT = '5433';
    process.env.DB_DATABASE = 'agent_task_test';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }),
    );
    await app.init();

    // ===== T4 fail-fast（v1.3·方向b，release-notes-v1.3-final §三 D4）=====
    // 前置依赖表存在性校验：取代"0行断言失败"成为第一现场——环境未就绪时
    // 显式环境错误（而非深层0行/undefined断言误导排障方向）。
    // spec依赖链表：users(auth注册/登录)/tasks/comments(通知触发链)/
    // notifications(FK链断言)/agents(种子agent负例)。
    const dsProbe = app.get(DataSource);
    const REQUIRED_TABLES = ['users', 'tasks', 'comments', 'notifications', 'agents'];
    const missing: string[] = [];
    for (const table of REQUIRED_TABLES) {
      const r: Array<{ reg: string | null }> = await dsProbe.query(
        `SELECT to_regclass($1) AS reg`,
        [`public.${table}`],
      );
      if (!r[0]?.reg) missing.push(table);
    }
    if (missing.length > 0) {
      throw new Error(
        `[T4 fail-fast] 依赖表缺失: ${missing.join(', ')}——环境未就绪，拒绝执行`,
      );
    }

    // D1-b伴生不变式（案b零残留）：user_notification_preferences表必须不存在
    // （案b已drop；若存在=环境残留旧结构，显式报错拒绝执行）
    const residue: Array<{ reg: string | null }> = await dsProbe.query(
      `SELECT to_regclass($1) AS reg`,
      ['public.user_notification_preferences'],
    );
    if (residue[0]?.reg) {
      throw new Error(
        `[T4 fail-fast] 零残留不变式违反: user_notification_preferences表存在(${residue[0].reg})——案b已drop，环境残留，拒绝执行`,
      );
    }

    const mk = async (tag: string) => {
      const email = `fkx_${runId}_${tag}@sprint.local`;
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email, password: 'Test123!@#', name: `FKX ${tag}` })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Test123!@#' })
        .expect(201);
      return login.body.data.accessToken;
    };
    creatorToken = await mk('creator');
    commenterToken = await mk('commenter');

    // commenter晋admin：canAccessTask=creator∨assignee∨admin，admin合法参与他人任务评论
    // （G3参与门有独立spec覆盖；本spec聚焦真FK通知链，口径=QA"自建账号+DB晋admin"）
    const ds = app.get(DataSource);
    await ds.query(`UPDATE users SET role = 'admin' WHERE email = $1`, [
      `fkx_${runId}_commenter@sprint.local`,
    ]);
  });

  /** TEST库种子agent（b0000000-…）——负例/正例需真实agent id以隔离CHECK为唯一违反源 */
  const getSeedAgentId = async (): Promise<string> => {
    const ds = app.get(DataSource);
    const r = await ds.query(`SELECT id FROM agents ORDER BY id LIMIT 1`);
    expect(r.length).toBeGreaterThan(0);
    return r[0].id;
  };

  afterAll(async () => {
    await closeApp(app);
  });

  it('should_persist_comment_added_notification_for_task_creator_across_real_fk', async () => {
    // 1. creator建任务
    const created = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ title: `FKX task ${runId}`, description: 'bug-02 integration probe' })
      .expect(201);
    taskId = created.body.data.id;
    expect(taskId).toBeDefined();

    // 2. creator userId：直读task行creator_id裸列（TD-001后无creator关系，API不外露）
    const taskRepo = app.get(getRepositoryToken(Task));
    const taskRow = await taskRepo.findOne({ where: { id: taskId } });
    creatorUserId = taskRow?.creatorId as string;

    // 3. commenter落评论（触发通知链——真FK层）
    await request(app.getHttpServer())
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set('Authorization', `Bearer ${commenterToken}`)
      .send({ content: 'integration comment for fk chain' })
      .expect(201);

    // 4. 断言：creator名下存在COMMENT_ADDED通知且FK未被吞（C方案=写recipient_user_id列）
    const repo = app.get(getRepositoryToken(Notification));
    const rows = await repo.find({
      where: { relatedTaskId: taskId, type: NotificationType.COMMENT_ADDED },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].recipientUserId).toBe(creatorUserId);
    expect(rows[0].recipientAgentId).toBeNull();

    // 5. 用户面读路径端到端（定稿v2: GET /notifications过滤recipient_user_id=req.user.id）
    const list = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${creatorToken}`)
      .expect(200);
    const items = list.body?.data?.items ?? [];
    const mine = items.find(
      (n: any) => n.type === NotificationType.COMMENT_ADDED && n.relatedTaskId === taskId,
    );
    expect(mine).toBeDefined();
  });

  it('should_not_notify_when_commenter_is_task_creator', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ title: `FKX self task ${runId}`, description: 'self-comment probe' })
      .expect(201);
    const selfTaskId = created.body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/tasks/${selfTaskId}/comments`)
      .set('Authorization', `Bearer ${creatorToken}`)
      .send({ content: 'self comment' })
      .expect(201);

    const repo = app.get(getRepositoryToken(Notification));
    const rows = await repo.find({
      where: { relatedTaskId: selfTaskId, type: NotificationType.COMMENT_ADDED },
    });
    expect(rows.length).toBe(0);
  });

  describe('XOR CHECK negatives (真实DB约束层)', () => {
    const expectReject = async (patch: Record<string, unknown>, constraint: string) => {
      const repo = app.get(getRepositoryToken(Notification));
      await expect(
        repo.save(
          repo.create({
            type: NotificationType.SYSTEM_MESSAGE,
            title: 'xor probe',
            ...patch,
          } as any),
        ),
      ).rejects.toThrow(new RegExp(constraint));
    };

    it('should_reject_when_both_recipient_columns_null (CK_notif_recipient_xor)', async () => {
      await expectReject(
        { recipientAgentId: null, recipientUserId: null },
        'CK_notif_recipient_xor',
      );
    });

    it('should_reject_when_both_recipient_columns_set (CK_notif_recipient_xor)', async () => {
      await expectReject(
        { recipientAgentId: await getSeedAgentId(), recipientUserId: creatorUserId },
        'CK_notif_recipient_xor',
      );
    });

    it('should_reject_when_both_sender_columns_set (CK_notif_sender_atmost1)', async () => {
      await expectReject(
        {
          recipientAgentId: await getSeedAgentId(),
          senderAgentId: await getSeedAgentId(),
          senderUserId: creatorUserId,
        },
        'CK_notif_sender_atmost1',
      );
    });

    it('should_accept_system_notification_with_both_sender_columns_null', async () => {
      const repo = app.get(getRepositoryToken(Notification));
      const saved = await repo.save(
        repo.create({
          recipientAgentId: await getSeedAgentId(),
          type: NotificationType.SYSTEM_MESSAGE,
          title: 'xor probe accept',
        } as any),
      );
      expect(saved.id).toBeDefined();
      await repo.delete(saved.id); // 探针清零
    });
  });
});
