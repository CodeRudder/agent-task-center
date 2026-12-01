import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { UserPlaneThrottlerGuard } from '../src/common/guards/user-plane-throttler.guard';
import { User } from '../src/modules/user/entities/user.entity';

/**
 * Write-surface controller-binding e2e (v1.1.4 pool #1).
 * Design: docs/design/write-surface-e2e-v1.1.4.md @ 05fe89f (Architect-approved).
 *
 * - Matrix: PUT / PATCH /tasks/:id, PATCH progress, PATCH status x
 *   {creator, assignee, admin} positive (200) + non-participant 403 negative.
 * - DELETE row: 3 positive cases are stable across T2 gating; the non-participant
 *   403 case is skipped until TD-003/T2 gates remove() (fail-open today).
 * - Throttler: APP_GUARD-registered UserPlaneThrottlerGuard is overridden with a
 *   class-level provider stub (Architect correction; overrideGuard does not work
 *   for APP_GUARD globals). Rate limiting itself is verified by TC-050~053.
 * - Admin fixture: direct DB role promotion; jwt.strategy re-reads role per
 *   request (Architect-verified), no re-login needed.
 * - DB pinned to TEST (5433/agent_task_test); runId emails for idempotency.
 */
describe('Task Write-Surface E2E (controller-binding lock)', () => {
  let app: INestApplication;
  const runId = Date.now();
  const password = 'E2ePass#2026';

  let creatorToken: string;
  let assigneeToken: string;
  let adminToken: string;
  let outsiderToken: string;
  let assigneeUserId: string;

  let mainTaskId: string;
  // optimistic-lock version chain (main@592fa48+): positive writes bump, tests track
  let version = 1;
  // adv: positive writes consume + advance (DB bumps on success);
  // cur: negative cases pin CURRENT version so 403/404 comes from the access
  // gate, never from a 400/409 version artifact.
  const adv = () => ({ expectedVersion: version++ });
  const cur = () => ({ expectedVersion: version });
  let statusTaskIds: string[]; // one fresh 'todo' task per identity (todo->in_progress)
  let delTaskIds: string[];    // one fresh task per identity for DELETE positive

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
      const email = `e2e_${name}_${runId}@sprint.local`;
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email, password, name: `E2E ${name}` })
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

    // Admin fixture: direct DB promotion (role re-read per request)
    const dataSource = app.get(DataSource);
    await dataSource.getRepository(User).update({ email: admin.email }, { role: 'admin' });

    const createTask = async (title: string, withAssignee = false) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${creatorToken}`)
        .send({
          title,
          description: 'write-surface e2e fixture',
          status: 'todo',
          priority: 'medium',
          ...(withAssignee ? { assigneeId: assigneeUserId } : {}),
        })
        .expect(201);
      return res.body.data.id as string;
    };

    mainTaskId = await createTask(`ws-main-${runId}`, true);
    // main@592fa48+: UpdateTaskDto requires expectedVersion (optimistic lock).
    // Sequential positive writes each bump version; tests track the chain.
    const mainView = await request(app.getHttpServer())
      .get(`/api/v1/tasks/${mainTaskId}`)
      .set(as(creatorToken))
      .expect(200);
    version = mainView.body.data.version ?? 1;
    statusTaskIds = [ // assigneeId attached: assignee must pass the T1 predicate too
      await createTask(`ws-st-creator-${runId}`, true),
      await createTask(`ws-st-assignee-${runId}`, true),
      await createTask(`ws-st-admin-${runId}`, true),
    ];
    delTaskIds = [ // assigneeId attached: assignee must pass the T2 remove() gate
      await createTask(`ws-del-creator-${runId}`, true),
      await createTask(`ws-del-assignee-${runId}`, true),
      await createTask(`ws-del-admin-${runId}`, true),
    ];
  });

  afterAll(async () => {
    await app.close();
  });

  describe('PUT /tasks/:id', () => {
    it('creator -> 200', async () => {
      const res = await request(app.getHttpServer())
        .put(`/api/v1/tasks/${mainTaskId}`)
        .set(as(creatorToken))
        .send({ title: `ws-put-creator-${runId}`, ...adv() })
        .expect(200);
      expect(res.body.data.id).toBe(mainTaskId);
    });
    it('assignee -> 200', async () => {
      const res = await request(app.getHttpServer())
        .put(`/api/v1/tasks/${mainTaskId}`)
        .set(as(assigneeToken))
        .send({ title: `ws-put-assignee-${runId}`, ...adv() })
        .expect(200);
      expect(res.body.data.id).toBe(mainTaskId);
    });
    it('admin -> 200', async () => {
      const res = await request(app.getHttpServer())
        .put(`/api/v1/tasks/${mainTaskId}`)
        .set(as(adminToken))
        .send({ title: `ws-put-admin-${runId}`, ...adv() })
        .expect(200);
      expect(res.body.data.id).toBe(mainTaskId);
    });
    it('non-participant -> 403, zero task data leak', async () => {
      const res = await request(app.getHttpServer())
        .put(`/api/v1/tasks/${mainTaskId}`)
        .set(as(outsiderToken))
        .send({ title: `ws-put-outsider-${runId}`, ...cur() }) // valid version: 403 must come from the gate, not 400
        .expect(403);
      expect(res.body.data).toBeUndefined();
      expect(res.body.statusCode).toBe(403);
    });
  });

  describe('PATCH /tasks/:id', () => {
    it('creator -> 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${mainTaskId}`)
        .set(as(creatorToken))
        .send({ title: `ws-patch-creator-${runId}`, ...adv() })
        .expect(200);
      expect(res.body.data.id).toBe(mainTaskId);
    });
    it('assignee -> 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${mainTaskId}`)
        .set(as(assigneeToken))
        .send({ title: `ws-patch-assignee-${runId}`, ...adv() })
        .expect(200);
      expect(res.body.data.id).toBe(mainTaskId);
    });
    it('admin -> 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${mainTaskId}`)
        .set(as(adminToken))
        .send({ title: `ws-patch-admin-${runId}`, ...adv() })
        .expect(200);
      expect(res.body.data.id).toBe(mainTaskId);
    });
    it('non-participant -> 403, zero task data leak', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${mainTaskId}`)
        .set(as(outsiderToken))
        .send({ title: `ws-patch-outsider-${runId}`, ...cur() }) // valid version: 403 must come from the gate
        .expect(403);
      expect(res.body.data).toBeUndefined();
      expect(res.body.statusCode).toBe(403);
    });
  });

  describe('PATCH /tasks/:id/progress', () => {
    it('creator -> 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${mainTaskId}/progress`)
        .set(as(creatorToken))
        .send({ progress: 25 })
        .expect(200);
      expect(res.body.data.id).toBe(mainTaskId);
    });
    it('assignee -> 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${mainTaskId}/progress`)
        .set(as(assigneeToken))
        .send({ progress: 50 })
        .expect(200);
      expect(res.body.data.id).toBe(mainTaskId);
    });
    it('admin -> 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${mainTaskId}/progress`)
        .set(as(adminToken))
        .send({ progress: 75 })
        .expect(200);
      expect(res.body.data.id).toBe(mainTaskId);
    });
    it('non-participant -> 403, zero task data leak', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${mainTaskId}/progress`)
        .set(as(outsiderToken))
        .send({ progress: 99 })
        .expect(403);
      expect(res.body.data).toBeUndefined();
      expect(res.body.statusCode).toBe(403);
    });
  });

  describe('PATCH /tasks/:id/status', () => {
    // Each identity transitions its own fresh 'todo' task: todo -> in_progress.
    it('creator -> 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${statusTaskIds[0]}/status`)
        .set(as(creatorToken))
        .send({ status: 'in_progress', reason: 'e2e creator' })
        .expect(200);
      expect(res.body.data.id).toBe(statusTaskIds[0]);
    });
    it('assignee -> 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${statusTaskIds[1]}/status`)
        .set(as(assigneeToken))
        .send({ status: 'in_progress', reason: 'e2e assignee' })
        .expect(200);
      expect(res.body.data.id).toBe(statusTaskIds[1]);
    });
    it('admin -> 200', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${statusTaskIds[2]}/status`)
        .set(as(adminToken))
        .send({ status: 'in_progress', reason: 'e2e admin' })
        .expect(200);
      expect(res.body.data.id).toBe(statusTaskIds[2]);
    });
    it('non-participant -> 403, zero task data leak', async () => {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${mainTaskId}/status`)
        .set(as(outsiderToken))
        .send({ status: 'in_progress', reason: 'e2e outsider' })
        .expect(403);
      expect(res.body.data).toBeUndefined();
      expect(res.body.statusCode).toBe(403);
    });
  });

  describe('DELETE /tasks/:id', () => {
    // Positive cases are stable across T2 gating (creator/assignee/admin allowed).
    it('creator -> 200', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${delTaskIds[0]}`)
        .set(as(creatorToken))
        .expect(200);
      expect(res.body.success).toBe(true);
    });
    it('assignee -> 200', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${delTaskIds[1]}`)
        .set(as(assigneeToken))
        .expect(200);
      expect(res.body.success).toBe(true);
    });
    it('admin -> 200', async () => {
      const res = await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${delTaskIds[2]}`)
        .set(as(adminToken))
        .expect(200);
      expect(res.body.success).toBe(true);
    });
    it('non-participant -> 404 [activated with TD-003/T2 remove() write gate]', async () => {
      // T2 landed: remove() gated 404-for-both (anti-enumeration); was fail-open
      // since a8358707 (v1.0). Flipped from it.skip together with QA matrix #11.
      const res = await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${mainTaskId}`)
        .set(as(outsiderToken))
        .expect(404);
      expect(res.body.data).toBeUndefined();
      expect(res.body.message).toBe('Task not found');
    });
  });
});
