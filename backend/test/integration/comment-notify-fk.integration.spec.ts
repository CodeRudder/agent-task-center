import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppModule } from '../../src/app.module';
import { Notification } from '../../src/modules/notification/entities/notification.entity';
import { NotificationType } from '../../src/modules/notification/entities/notification.entity';
import { Task } from '../../src/modules/task/entities/task.entity';

/**
 * BUG-2026-12-04-02 集成断言（真库FK层，v1.0.9.3批激活）。
 *
 * 缺陷链：notifications.recipient_id/sender_id FK→agents(id)，评论通知链
 * 传入users表ID → FK violation 被 comment.service try/catch 吞 → 通知结构性不可达。
 * 纯mock单测（notification-relations-lock.spec.ts 3锁）触不到真FK——本spec用
 * TEST库(5433/agent_task_test)走全链补位。
 *
 * ⏸ describe.skip 原因：当前schema下断言必红（BUG-02未修）。
 * ✅ 激活条件：architect schema定稿（C双收件列 vs A+agent面兼容）落地修复后，
 *    recipient查询谓词按定稿schema调整（TODO标注处），随v1.0.9.3一起转绿。
 */
describe.skip('Comment notification FK chain (BUG-2026-12-04-02, v1.0.9.3)', () => {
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
  });

  afterAll(async () => {
    await app.close();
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

    // 4. 断言：creator名下存在COMMENT_ADDED通知且FK未被吞
    //    TODO(v1.0.9.3): schema定稿后改为 recipient_user_id / recipient_agent_id 双列谓词
    const repo = app.get(getRepositoryToken(Notification));
    const rows = await repo.find({
      where: { relatedTaskId: taskId, type: NotificationType.COMMENT_ADDED },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].recipientId).toBe(creatorUserId);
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
});
