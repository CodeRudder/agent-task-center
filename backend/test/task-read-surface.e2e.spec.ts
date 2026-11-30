import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { UserPlaneThrottlerGuard } from '../src/common/guards/user-plane-throttler.guard';
import { User } from '../src/modules/user/entities/user.entity';

/**
 * TD-003/T2 read-plane object-level ACL e2e (design: td-003-read-acl.md).
 *
 * - Single read: participants 200 / non-participant 404-for-both (byte-equal
 *   with nonexistent id, anti-enumeration).
 * - List reads: filtered (non-admin sees only creator-or-assignee rows; admin full).
 * - Sub-resource reads (status-histories / comments / history / comment
 *   controller task/:taskId): gated, non-participant 404.
 * - remove() write gate (T2 collection): non-participant 404-for-both.
 * - Agent plane untouched (covered by existing suites as regression net).
 */
describe('Task Read-Surface E2E (T2 object-level ACL)', () => {
  let app: INestApplication;
  const runId = Date.now();
  const password = 'E2ePass#2026';
  const NON_EXISTENT_ID = '00000000-0000-4000-8000-000000000000'; // valid uuid, never a task

  let creatorToken: string;
  let assigneeToken: string;
  let adminToken: string;
  let outsiderToken: string;
  let assigneeUserId: string;

  let taskAId: string; // creator->assignee
  let taskBId: string; // creator only
  let taskCId: string; // outsider own
  let taskDId: string; // remove() arena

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
      const email = `t2_${name}_${runId}@sprint.local`;
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email, password, name: `T2 ${name}` })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password })
        .expect(201);
      return { token: login.body.data.accessToken, userId: login.body.data.user.id, email };
    };

    const creator = await registerAndLogin('creator');
    const assignee = await registerAndLogin('assignee');
    const admin = await registerAndLogin('admin');
    const outsider = await registerAndLogin('outsider');
    creatorToken = creator.token;
    assigneeToken = assignee.token;
    adminToken = admin.token;
    outsiderToken = outsider.token;
    assigneeUserId = assignee.userId;

    const dataSource = app.get(DataSource);
    await dataSource.getRepository(User).update({ email: admin.email }, { role: 'admin' });

    const createTask = async (token: string, title: string, withAssignee = false) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set(as(token))
        .send({
          title,
          description: 'T2 read-surface e2e fixture',
          status: 'todo',
          priority: 'medium',
          ...(withAssignee ? { assigneeId: assigneeUserId } : {}),
        })
        .expect(201);
      return res.body.data.id as string;
    };

    taskAId = await createTask(creatorToken, `t2-a-${runId}`, true);
    taskBId = await createTask(creatorToken, `t2-b-${runId}`);
    taskCId = await createTask(outsiderToken, `t2-c-${runId}`);
    taskDId = await createTask(creatorToken, `t2-d-${runId}`);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /tasks/:id (single read gate)', () => {
    it('creator -> 200', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskAId}`)
        .set(as(creatorToken))
        .expect(200);
      expect(res.body.data.id).toBe(taskAId);
    });
    it('assignee -> 200', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskAId}`)
        .set(as(assigneeToken))
        .expect(200);
      expect(res.body.data.id).toBe(taskAId);
    });
    it('admin -> 200', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskAId}`)
        .set(as(adminToken))
        .expect(200);
      expect(res.body.data.id).toBe(taskAId);
    });
    it('non-participant -> 404, byte-equal with nonexistent id (anti-enumeration)', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskAId}`)
        .set(as(outsiderToken))
        .expect(404);
      expect(res.body.message).toBe('Task not found');

      const ghost = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${NON_EXISTENT_ID}`)
        .set(as(outsiderToken))
        .expect(404);
      const strip = (b: any) => {
        const { timestamp, ...rest } = b ?? {};
        return JSON.stringify(rest);
      };
      expect(strip(res.body)).toBe(strip(ghost.body));
    });
  });

  describe('GET /tasks (list filter)', () => {
    it('non-admin sees only own rows', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/tasks')
        .set(as(outsiderToken))
        .expect(200);
      const ids = res.body.data.items.map((t: any) => t.id);
      expect(ids).toContain(taskCId);
      expect(ids).not.toContain(taskAId);
      expect(ids).not.toContain(taskBId);
    });
    it('creator sees own + assigned rows', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/tasks')
        .set(as(creatorToken))
        .expect(200);
      const ids = res.body.data.items.map((t: any) => t.id);
      expect(ids).toContain(taskAId);
      expect(ids).toContain(taskBId);
      expect(ids).not.toContain(taskCId);
    });
    it('admin sees full corpus (total-based: id-membership flaky on accumulating DB pagination)', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/tasks')
        .set(as(adminToken))
        .expect(200);
      const total = res.body.data.total ?? res.body.data.items.length;
      const creatorView = await request(app.getHttpServer())
        .get('/api/v1/tasks')
        .set(as(creatorToken))
        .expect(200);
      const creatorTotal = creatorView.body.data.total ?? creatorView.body.data.items.length;
      // admin view is a strict superset: >= this run's 4 fixtures AND >= creator view
      expect(total).toBeGreaterThanOrEqual(4);
      expect(total).toBeGreaterThanOrEqual(creatorTotal);
    });
  });

  describe('sub-resource reads (bypass-proof gate)', () => {
    it('GET /tasks/:id/status-histories - non-participant 404', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskBId}/status-histories`)
        .set(as(outsiderToken))
        .expect(404);
    });
    it('GET /tasks/:id/comments - non-participant 404', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskBId}/comments`)
        .set(as(outsiderToken))
        .expect(404);
    });
    it('GET /tasks/:id/history - non-participant 404', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskBId}/history`)
        .set(as(outsiderToken))
        .expect(404);
    });
    it('GET /comments/task/:taskId - non-participant 404', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/comments/task/${taskBId}`)
        .set(as(outsiderToken))
        .expect(404);
    });
    it('participant sub-resource read still works (200)', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskAId}/status-histories`)
        .set(as(creatorToken))
        .expect(200);
      await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskAId}/comments`)
        .set(as(creatorToken))
        .expect(200);
    });
  });

  describe('GET /statistics/* (④裁定: aggregation follows participation domain)', () => {
    it('non-admin statistics aggregate only own rows (totalTasks exact, fresh user)', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/statistics/tasks')
        .set(as(outsiderToken))
        .expect(200);
      expect(res.body.data.totalTasks).toBe(1); // taskC only - never A/B/D of others
    });
    it('creator statistics aggregate own + assigned rows', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/statistics/tasks')
        .set(as(creatorToken))
        .expect(200);
      expect(res.body.data.totalTasks).toBe(3); // A(assigned) + B + D
    });
    it('admin statistics see full corpus (>= non-admin view)', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/statistics/tasks')
        .set(as(adminToken))
        .expect(200);
      expect(res.body.data.totalTasks).toBeGreaterThanOrEqual(4); // A+B+C+D(+history)
    });
    it('workload + trends respect the same subject filter', async () => {
      const wl = await request(app.getHttpServer())
        .get('/api/v1/statistics/workload')
        .set(as(outsiderToken))
        .expect(200);
      expect(wl.body.data.totalTasks).toBe(1);
      const tr = await request(app.getHttpServer())
        .get('/api/v1/statistics/trends')
        .set(as(outsiderToken))
        .expect(200);
      expect(tr.body.data.totalCreated).toBe(1); // trends DTO: totalCreated
    });
  });

  describe('DELETE /tasks/:id (T2 write gate, 404-for-both)', () => {
    it('non-participant -> 404, byte-equal with nonexistent id', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${taskDId}`)
        .set(as(outsiderToken))
        .expect(404);
      expect(res.body.message).toBe('Task not found');

      const ghost = await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${NON_EXISTENT_ID}`)
        .set(as(outsiderToken))
        .expect(404);
      const strip = (b: any) => {
        const { timestamp, ...rest } = b ?? {};
        return JSON.stringify(rest);
      };
      expect(strip(res.body)).toBe(strip(ghost.body));
    });
    it('task survives the rejected delete attempt', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${taskDId}`)
        .set(as(creatorToken))
        .expect(200);
      expect(res.body.data.id).toBe(taskDId);
    });
    it('creator can still delete own task', async () => {
      await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${taskDId}`)
        .set(as(creatorToken))
        .expect(200);
    });
  });
});
