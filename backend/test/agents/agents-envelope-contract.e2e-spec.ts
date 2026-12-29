import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { UserPlaneThrottlerGuard } from '../../src/common/guards/user-plane-throttler.guard';
import { User } from '../../src/modules/user/entities/user.entity';
import { closeApp } from '../helpers/app-teardown';

/**
 * TD-005 A3: agents域信封单层契约锁 (spec V1-V2, 2026-12-02)
 * - V1: 7路由载荷单层 — 载荷在 body.data 一层, body.data.data === undefined
 * - V2: token错误路径 — expiresInDays 非法 -> 400真码 + 统一错误体(非200包错)
 * - 基线: origin/release/v1.1.4 = 637ba99
 * - DB钉TEST(5433/agent_task_test), admin经DB直改role(即时生效, 同write-surface模式)
 */
describe('Agents Envelope Contract E2E (TD-005 A3)', () => {
  let app: INestApplication;
  const runId = Date.now();
  const password = 'E2ePass#2026';

  let adminToken: string;
  let createdAgentId: string;

  const as = (token: string) => ({ Authorization: `Bearer ${token}` });
  // 仅DTO白名单字段(CreateAgentDto: name/type/maxConcurrentTasks?/expiresInDays?)
  // — forbidNonWhitelisted下多带字段即400 (lesson#25)
  const agentPayload = () => ({
    name: `td005_agent_${runId}`,
    type: 'DEVELOPER',
  });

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

    // admin: register -> login -> DB直改role (RolesGuard即时生效)
    const email = `td005_admin_${runId}@sprint.local`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, name: 'TD005 Admin' })
      .expect(201);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(201);
    adminToken = login.body.data.accessToken;

    const dataSource = app.get(DataSource);
    await dataSource.getRepository(User).update({ email }, { role: 'admin' });
  });

  afterAll(async () => {
    await closeApp(app);
  });

  it('POST /agents — 201, 载荷单层 (V1)', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/agents')
      .set(as(adminToken))
      .send(agentPayload())
      .expect(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toBeDefined();
    expect(res.body.data.name).toBe(agentPayload().name);
    expect(res.body.data.data).toBeUndefined(); // 单层: 无内嵌envelope
    expect(res.body.data.success).toBeUndefined();
    createdAgentId = res.body.data.id;
    expect(createdAgentId).toBeDefined();
  });

  it('GET /agents — 列表载荷单层 (V1)', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/agents')
      .set(as(adminToken))
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data.items)).toBe(true);
    expect(typeof res.body.data.total).toBe('number');
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('GET /agents/:id — 单体载荷单层 (V1)', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/agents/${createdAgentId}`)
      .set(as(adminToken))
      .expect(200);
    expect(res.body.data.id).toBe(createdAgentId);
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('PUT /agents/:id — 更新载荷单层 (V1)', async () => {
    const res = await request(app.getHttpServer())
      .put(`/api/v1/agents/${createdAgentId}`)
      .set(as(adminToken))
      .send({ status: 'BUSY' })
      .expect(200);
    expect(res.body.data.status).toBe('BUSY');
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('POST /agents/:id/api-token — 生成载荷单层 (V1)', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/agents/${createdAgentId}/api-token`)
      .set(as(adminToken))
      .send({ expiresInDays: 30 })
      .expect(201);
    expect(typeof res.body.data.token).toBe('string');
    expect(typeof res.body.data.keyId).toBe('string');
    expect(res.body.data.expiresAt).toBeTruthy();
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('DELETE /agents/:id/api-token — 撤销载荷单层且200 (V1)', async () => {
    const res = await request(app.getHttpServer())
      .delete(`/api/v1/agents/${createdAgentId}/api-token`)
      .set(as(adminToken))
      .expect(200); // @HttpCode(OK) 保持
    expect(res.body.success).toBe(true);
    expect(res.body.data.message).toBe('API Token revoked successfully');
    expect(res.body.data.data).toBeUndefined();
  });

  it('POST /agents/:id/api-token/regenerate — 再生成载荷单层 (V1)', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/agents/${createdAgentId}/api-token/regenerate`)
      .set(as(adminToken))
      .send({ expiresInDays: 90 })
      .expect(201);
    expect(typeof res.body.data.token).toBe('string');
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('GET /admin/agents — admin兼容端点载荷单层 (V1/A8附录A)', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/admin/agents')
      .set(as(adminToken))
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data.items)).toBe(true);
    expect(typeof res.body.data.total).toBe('number');
    expect(res.body.data.data).toBeUndefined();
    expect(res.body.data.success).toBeUndefined();
  });

  it('POST /agents/:id/api-token — expiresInDays非法 -> 400真码+统一错误体 (V2)', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/agents/${createdAgentId}/api-token`)
      .set(as(adminToken))
      .send({ expiresInDays: 45 })
      .expect(400); // 真码: 非200包错
    expect(res.body.success).toBe(false);
    expect(res.body.statusCode).toBe(400);
    expect(res.body.message).toContain('expiresInDays');
  });

  it('POST /agents/:id/api-token/regenerate — expiresInDays非法 -> 400真码 (V2)', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/agents/${createdAgentId}/api-token/regenerate`)
      .set(as(adminToken))
      .send({ expiresInDays: 1 })
      .expect(400);
    expect(res.body.success).toBe(false);
    expect(res.body.statusCode).toBe(400);
    expect(res.body.message).toContain('expiresInDays');
  });
});
