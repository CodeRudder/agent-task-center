import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { UserPlaneThrottlerGuard } from '../src/common/guards/user-plane-throttler.guard';
import { User } from '../src/modules/user/entities/user.entity';

/**
 * TD-006 Phase 1: 内部面5处信封单层契约锁 (spec V1.3-scope-draft §B, 2026-12-02)
 * - admin-attachments 2 (orphans预览/清扫, admin)
 * - admin-lockouts 2 (preview/unlock, admin)
 * - task.controller deleteComment 1 (user面, 裸payload)
 * - 基线: feature/td005-backend c6f350c; DB钉TEST(5433/agent_task_test)
 */
describe('TD-006 Internal Envelope Contract E2E', () => {
  let app: INestApplication;
  const runId = Date.now();
  const password = 'E2ePass#2026';

  let adminToken: string;
  let userToken: string;
  let taskId: string;
  let commentId: string;

  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    process.env.DB_PORT = '5433';
    process.env.DB_DATABASE = 'agent_task_test';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(UserPlaneThrottlerGuard)
      .useValue({ canActivate: () => true })
      .compile();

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

    const registerAndLogin = async (name: string) => {
      const email = `td006_${name}_${runId}@sprint.local`;
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email, password, name: `TD006 ${name}` })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password })
        .expect(201);
      return { token: login.body.data.accessToken, email };
    };

    const admin = await registerAndLogin('admin');
    const user = await registerAndLogin('user');
    adminToken = admin.token;
    userToken = user.token;

    const dataSource = app.get(DataSource);
    await dataSource.getRepository(User).update({ email: admin.email }, { role: 'admin' });

    // user面夹具: task + comment
    const task = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set(as(userToken))
      .send({ title: `td006_task_${runId}`, description: 'TD-006 comment fixture' })
      .expect(201);
    taskId = task.body.data.id;
    const comment = await request(app.getHttpServer())
      .post(`/api/v1/tasks/${taskId}/comments`)
      .set(as(userToken))
      .send({ content: 'TD-006 comment to delete' })
      .expect(201);
    commentId = comment.body.data.id ?? comment.body.data.comment?.id;
    expect(commentId).toBeDefined();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /admin/attachments/orphans — admin载荷单层 (TD-006)', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/attachments/orphans')
      .set(as(adminToken))
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toBeDefined();
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('POST /admin/attachments/orphans/sweep — dryRun清扫载荷单层 (TD-006)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/admin/attachments/orphans/sweep')
      .set(as(adminToken))
      .send({ dryRun: true })
      .expect(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toBeDefined();
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('GET /admin/lockouts/:email — preview载荷单层 (TD-006)', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/admin/lockouts/td006_${runId}@sprint.local`)
      .set(as(adminToken))
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toBeDefined();
    expect(typeof res.body.data.locked).toBe('boolean');
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('DELETE /admin/lockouts/:email — unlock裸payload单层 (TD-006)', async () => {
    const res = await request(app.getHttpServer())
      .delete(`/api/v1/admin/lockouts/td006_${runId}@sprint.local`)
      .set(as(adminToken))
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual({ removed: expect.any(Boolean) });
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('DELETE /tasks/:id/comments/:commentId — 裸payload单层 (TD-006)', async () => {
    const res = await request(app.getHttpServer())
      .delete(`/api/v1/tasks/${taskId}/comments/${commentId}`)
      .set(as(userToken))
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual({ message: 'Comment deleted successfully' });
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });
});
