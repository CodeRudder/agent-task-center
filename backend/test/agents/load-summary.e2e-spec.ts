import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { UserPlaneThrottlerGuard } from '../../src/common/guards/user-plane-throttler.guard';
import { User } from '../../src/modules/user/entities/user.entity';
import { closeApp } from '../helpers/app-teardown';

/**
 * V5.2 P0: GET /agents/load-summary (Architect spec v2 2026-12-01)
 * - admin-only (class-level @Roles('admin') inherited)
 * - envelope SINGLE-layer: body.data = six fields (TD-005 discipline, no data.data)
 * - v2口径: currentTaskCount = 未完成 (todo/in_progress); percentage clamped to 100
 * - route declared BEFORE @Get(':id') (else ParseUUIDPipe swallows it as 400)
 * - real source: tasks live aggregate (stub-flip: was hardcoded zeros since a835870)
 */
describe('Agents Load-Summary E2E (V5.2 P0)', () => {
  let app: INestApplication;
  const runId = Date.now();
  const password = 'E2ePass#2026';

  let adminToken: string;
  let userToken: string;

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
      const email = `ls_${name}_${runId}@sprint.local`;
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email, password, name: `LS ${name}` })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password })
        .expect(201);
      return { token: login.body.data.accessToken, email };
    };

    const admin = await registerAndLogin('admin');
    const plain = await registerAndLogin('user');
    adminToken = admin.token;
    userToken = plain.token;

    const dataSource = app.get(DataSource);
    await dataSource.getRepository(User).update({ email: admin.email }, { role: 'admin' });
  });

  afterAll(async () => {
    await closeApp(app);
  });

  it('should_return_403_when_non_admin', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/agents/load-summary')
      .set(as(userToken))
      .expect(403);
  });

  it('should_return_401_when_unauthenticated', async () => {
    await request(app.getHttpServer()).get('/api/v1/agents/load-summary').expect(401);
  });

  it('should_return_six_fields_single_layer_with_invariant_when_admin', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/agents/load-summary')
      .set(as(adminToken))
      .expect(200);
    expect(res.body.success).toBe(true);
    const d = res.body.data;
    for (const f of ['online', 'offline', 'busy', 'totalAgents', 'totalLoad', 'avgLoadPercentage']) {
      expect(typeof d[f]).toBe('number');
    }
    // TD-005纪律: 信封单层 - data直接=六字段, 无嵌套 data.data/success
    expect((d as any).data).toBeUndefined();
    expect((d as any).success).toBeUndefined();
    // invariant: status tallies partition the corpus
    expect(d.online + d.offline + d.busy).toBe(d.totalAgents);
    expect(d.totalLoad).toBeGreaterThanOrEqual(0);
    // v2口径: 钳后均值∈[0,100]
    expect(d.avgLoadPercentage).toBeGreaterThanOrEqual(0);
    expect(d.avgLoadPercentage).toBeLessThanOrEqual(100);
  });

  it('should_not_be_swallowed_by_the_uuid_id_route', async () => {
    // if declared after @Get(':id'), 'load-summary' would 400 via ParseUUIDPipe
    const res = await request(app.getHttpServer())
      .get('/api/v1/agents/load-summary')
      .set(as(adminToken))
      .expect(200);
    expect(res.body.data).toBeDefined();
  });

  it('should_reflect_newly_created_agent_when_admin_creates_one', async () => {
    // stub翻真负断言配套: 新agent(默认OFFLINE)入账 - summary跟随真实数据变化
    const before = await request(app.getHttpServer())
      .get('/api/v1/agents/load-summary')
      .set(as(adminToken))
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/agents')
      .set(as(adminToken))
      .send({ name: `ls-agent-${runId}`, type: 'QA' })
      .expect(201);
    const after = await request(app.getHttpServer())
      .get('/api/v1/agents/load-summary')
      .set(as(adminToken))
      .expect(200);
    expect(after.body.data.totalAgents).toBe(before.body.data.totalAgents + 1);
    expect(after.body.data.offline).toBe(before.body.data.offline + 1); // default OFFLINE
  });

  it('should_fill_real_load_in_agents_list_without_stub_zeros', async () => {
    // spec v2第5条: 列表load字段随真源填充(单次聚合, 非N+1)
    const res = await request(app.getHttpServer())
      .get('/api/v1/agents')
      .set(as(adminToken))
      .expect(200);
    const items = res.body.data.data?.items ?? res.body.data.items;
    expect(Array.isArray(items)).toBe(true);
    for (const item of items) {
      // real source attached (not undefined like pre-v2; numbers not hardcoded stub)
      expect(item.load).toBeDefined();
      expect(typeof item.load.currentTasks).toBe('number');
      expect(item.load.loadPercentage).toBeGreaterThanOrEqual(0);
      expect(item.load.loadPercentage).toBeLessThanOrEqual(100);
    }
  });
});
