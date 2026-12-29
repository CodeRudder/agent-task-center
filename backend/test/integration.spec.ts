import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { closeApp } from './helpers/app-teardown';

/**
 * Bootstrap-aligned integration tests (v1.1.4 pool, lesson #14 fix).
 *
 * Test app now mirrors main.ts bootstrap: global prefix + ValidationPipe.
 * DB is pointed at the TEST database (5433/agent_task_test) so this spec
 * never writes to the dev database. Register uses a random suffix email
 * to stay idempotent across repeated runs.
 */
describe('Integration Tests', () => {
  let app: INestApplication;
  let token: string;
  const runId = Date.now();
  const testEmail = `itest_${runId}@sprint.local`;
  const testPassword = 'Test123!@#';

  beforeAll(async () => {
    process.env.DB_PORT = '5433';
    process.env.DB_DATABASE = 'agent_task_test';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1'); // mirror main.ts bootstrap (lesson #14)
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: {
          enableImplicitConversion: true,
        },
      }),
    );
    await app.init();

    // Register + login once; JWT reused by authenticated cases below.
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email: testEmail, password: testPassword, name: 'Integration Tester' })
      .expect(201);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: testEmail, password: testPassword })
      .expect(201);
    token = login.body.data.accessToken; // global response wrapper: {success,statusCode,message,data}
    expect(token).toBeDefined();
  });

  afterAll(async () => {
    await closeApp(app);
  });

  describe('Health Check', () => {
    it('/ (GET) - should return health status', () => {
      return request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(200)
        .expect((res) => {
          expect(res.body).toBeDefined();
        });
    });
  });

  describe('Auth Endpoints', () => {
    it('/auth/register (POST) - should register new user', () => {
      const email = `itest_${runId}_dup@sprint.local`;
      return request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email, password: testPassword, name: 'Integration Tester' })
        .expect(201);
    });

    it('/auth/login (POST) - should login user', () => {
      return request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: testEmail, password: testPassword })
        .expect(201);
    });
  });

  describe('Task Endpoints', () => {
    let createdTaskId: string;

    it('/tasks (GET) - should return tasks list', () => {
      return request(app.getHttpServer())
        .get('/api/v1/tasks')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    });

    it('/tasks (POST) - should create task', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'New Task',
          description: 'Task description',
          status: 'todo', // TaskStatus enum truth (was stale 'pending')
          priority: 'medium',
        })
        .expect(201);
      createdTaskId = res.body?.data?.id ?? res.body?.id; // wrapper-aware
      expect(createdTaskId).toBeDefined();
    });

    it('/tasks/:id/status (PATCH) - creator should update status (P1 wiring regression)', async () => {
      // lesson#13 replay: service-level specs pass objects directly and cannot catch
      // controller binding bugs; only HTTP-level tests can. Ref: td003-t1 live-fire #3.
      if (!createdTaskId) return; // guard: only runs when create succeeded
      // §8.4: /status now requires expectedVersion — fetch current version first
      const detail = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${createdTaskId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const currentVersion = detail.body?.data?.version ?? detail.body?.version;
      await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${createdTaskId}/status`)
        .set('Authorization', `Bearer ${token}`)
        .send({ status: 'in_progress', reason: 'P1 wiring regression cover', expectedVersion: currentVersion })
        .expect(200);
    });

    it('/tasks/:id/status (PATCH) - non-participant should get 403', async () => {
      // lesson#13: controller binding covered at HTTP level; predicate fail-closed for outsiders
      if (!createdTaskId) return;
      const outsiderEmail = `outsider_${runId}@sprint.local`;
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email: outsiderEmail, password: testPassword, name: 'Outsider' })
        .expect(201);
      const outsiderLogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: outsiderEmail, password: testPassword })
        .expect(201);
      const outsiderToken = outsiderLogin.body.data.accessToken;
      // §8.4: /status requires expectedVersion - fetch CURRENT version as creator so
      // the 403 comes from the ACL gate, never masked by a ValidationPipe 400 (QA R-pinned).
      const currentVersionView = await request(app.getHttpServer())
        .get(`/api/v1/tasks/${createdTaskId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const currentVersion = currentVersionView.body?.data?.version ?? currentVersionView.body?.version;
      await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${createdTaskId}/status`)
        .set('Authorization', `Bearer ${outsiderToken}`)
        .send({ status: 'completed', expectedVersion: currentVersion })
        .expect(403);
    });

    it('/tasks/:id (DELETE) - creator should clean up own task', async () => {
      if (!createdTaskId) return; // guard: only runs when create succeeded
      await request(app.getHttpServer())
        .delete(`/api/v1/tasks/${createdTaskId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200) // wrapper interceptor normalizes void -> 200 {success:true}
        .expect((res) => {
          expect(res.body?.success).toBe(true);
        });
    });
  });
});
