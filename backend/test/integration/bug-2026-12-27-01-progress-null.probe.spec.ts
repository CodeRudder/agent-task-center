/**
 * BUG-2026-12-27-01 修复回归spec（探针升级版）: progress:null 显式拒绝为 400
 * ══════════════════════════════════════════════════════════════════════
 * 行为变更（PM裁定，2026-12-27）: 修复前两平面 progress:null 穿透校验直达 DB，
 * 触发 PostgreSQL NOT NULL 违约（23502）以 500 泄出。修复后（照 BUG-V106-01
 * title 先例模式 @ValidateIf+@IsDefined）:
 *   - 显式 null      -> 400，错误信息含 PROGRESS_REQUIRED（三DTO:
 *                       CreateTaskDto / UpdateTaskDto / CreateAgentTaskDto）
 *   - 不带 progress   -> 仍合法（可选语义保留，服务层默认落库 0）
 *   - progress 0/100  -> 仍合法
 *
 * 覆盖层级:
 *   层1 校验层: 镜像 src/main.ts 的 ValidationPipe（whitelist+forbidNonWhitelisted+
 *              transform+enableImplicitConversion:false）直证 null 被拒且含
 *              PROGRESS_REQUIRED、缺省/0/100 放行。
 *   层3 HTTP端到端(真库): AppModule + 真 ValidationPipe + TEST库(5433/agent_task_test)，
 *              实证 POST /tasks、PATCH /tasks/:id、POST /agent/tasks 三场景
 *              稳定 400 + PROGRESS_REQUIRED，且负向请求零落库、PATCH 行不被污染；
 *              正向回归 0/100/缺省 三通道通过并落库期望值。
 *   佐证: 持久化边界 spy 实证 null 永不出现在 save()/set() 实参中（passthrough）。
 *
 * 红线合规: 仅打 TEST 库（5433/agent_task_test，同 test/integration/comment-notify-fk
 *           已在档先例），零触碰 PROD(3001/5432/5434)。产生的任务行带
 *           `PROBE-BUG-2026-12-27-01-<runId>` 前缀留痕审计（遵循"禁再追加清理"红线，不删行）。
 */
import { Test } from '@nestjs/testing';
import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { CreateTaskDto, UpdateTaskDto } from '../../src/modules/task/dto/task.dto';
import { CreateAgentTaskDto } from '../../src/modules/agent-api/dto/agent-task.dto';
import { Task } from '../../src/modules/task/entities/task.entity';
import { closeApp } from '../helpers/app-teardown';

/** 层1: 校验管道必须逐项镜像 src/main.ts 全局 ValidationPipe（含显式钉死的隐式转换开关） */
const prodPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: false },
});

const PROBE_TAG = 'PROBE-BUG-2026-12-27-01';
const TEST_DB: Record<string, string> = { DB_PORT: '5433', DB_DATABASE: 'agent_task_test' };

/** TEST库种子agent（b0000000-…，2026-12-27 P3规范化后RFC v4格式 scripts/migrate-seed-uuids.js） */
const SEED_AGENT_ID = 'b0000000-0000-4000-8000-000000000001';

describe(`BUG-2026-12-27-01 progress:null 修复回归（null显式拒绝400 PROGRESS_REQUIRED） ${PROBE_TAG}`, () => {
  // ─── 层1: 校验层实证（确定性，不依赖DB） ───
  describe('层1 校验层: progress:null 被拒（PROGRESS_REQUIRED），缺省/0/100放行', () => {
    const transformAs = (metatype: unknown, payload: unknown) =>
      prodPipe.transform(payload, { type: 'body', metatype: metatype as never });

    const captureRejection = async (metatype: unknown, payload: unknown): Promise<BadRequestException> =>
      (await transformAs(metatype, payload).catch((e: unknown) => e)) as BadRequestException;

    it('should_reject_progress_null_with_400_progress_required_when_main_plane_CreateTaskDto', async () => {
      const err = await captureRejection(CreateTaskDto, { title: `${PROBE_TAG}-l1`, progress: null });
      expect(err).toBeInstanceOf(BadRequestException);
      // eslint-disable-next-line no-console
      console.log(`[PROBE BUG-2026-12-27-01][L1] POST /tasks 层: progress:null -> 400 body=${JSON.stringify(err.getResponse())}`);
      expect(JSON.stringify(err.getResponse())).toContain('PROGRESS_REQUIRED');
    });

    it('should_reject_progress_null_with_400_progress_required_when_main_plane_UpdateTaskDto', async () => {
      const err = await captureRejection(UpdateTaskDto, { expectedVersion: 1, progress: null });
      expect(err).toBeInstanceOf(BadRequestException);
      // eslint-disable-next-line no-console
      console.log(`[PROBE BUG-2026-12-27-01][L1] PATCH /tasks/:id 层: progress:null -> 400 body=${JSON.stringify(err.getResponse())}`);
      expect(JSON.stringify(err.getResponse())).toContain('PROGRESS_REQUIRED');
    });

    it('should_reject_progress_null_with_400_progress_required_when_agent_plane_CreateAgentTaskDto', async () => {
      const err = await captureRejection(CreateAgentTaskDto, { title: `${PROBE_TAG}-l1`, progress: null });
      expect(err).toBeInstanceOf(BadRequestException);
      // eslint-disable-next-line no-console
      console.log(`[PROBE BUG-2026-12-27-01][L1] POST /agent/tasks 层: progress:null -> 400 body=${JSON.stringify(err.getResponse())}`);
      expect(JSON.stringify(err.getResponse())).toContain('PROGRESS_REQUIRED');
    });

    it('should_still_allow_absent_progress_on_all_three_dtos_optional_semantics_preserved', async () => {
      // 可选语义回归: 不带 progress（undefined）必须仍放行（服务层默认0）
      await expect(transformAs(CreateTaskDto, { title: 'x' })).resolves.toBeDefined();
      await expect(transformAs(UpdateTaskDto, { expectedVersion: 1 })).resolves.toBeDefined();
      await expect(transformAs(CreateAgentTaskDto, { title: 'x' })).resolves.toBeDefined();
    });

    it('should_still_accept_progress_0_and_100_on_all_three_dtos', async () => {
      for (const good of [0, 100]) {
        await expect(transformAs(CreateTaskDto, { title: 'x', progress: good })).resolves.toBeDefined();
        await expect(transformAs(UpdateTaskDto, { expectedVersion: 1, progress: good })).resolves.toBeDefined();
        await expect(transformAs(CreateAgentTaskDto, { title: 'x', progress: good })).resolves.toBeDefined();
      }
    });

    it('should_still_reject_out_of_range_progress_when_pipe_meets_numeric_boundary_on_both_planes', async () => {
      // 反向对照: 同一管道下越界值仍须400 —— 证明 null 拒绝未误伤既有数值校验
      for (const bad of [-1, 101]) {
        await expect(transformAs(CreateTaskDto, { title: 'x', progress: bad })).rejects.toThrow();
        await expect(transformAs(CreateAgentTaskDto, { title: 'x', progress: bad })).rejects.toThrow();
      }
    });
  });

  // ─── 层3: 真库端到端回归 ───
  let app: INestApplication;
  let ds: DataSource;
  let userToken: string;
  let agentJwt: string;
  const runId = Date.now();
  /** 持久化边界捕获: save() 实参与 update QueryBuilder.set() 实参（passthrough，不改行为） */
  const boundary = {
    savePayloads: [] as Array<Record<string, unknown>>,
    setPayloads: [] as Array<Record<string, unknown>>,
  };
  /** 服务端未处理异常捕获（非0预期: 修复后三场景必须零500） */
  const serverErrors: unknown[] = [];
  let origConsoleError: typeof console.error;

  beforeAll(async () => {
    Object.assign(process.env, TEST_DB);

    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();
    ds = app.get(DataSource);

    // 服务端500捕获（passthrough spy）: 修复后全spec必须零未处理异常
    origConsoleError = console.error;
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (args[0] === 'Unhandled exception:' && args.length > 1) serverErrors.push(args[1]);
      return (origConsoleError as (...a: unknown[]) => void)(...args);
    });

    // 持久化边界 passthrough spy
    const taskRepo = app.get(getRepositoryToken(Task));
    const origSave = taskRepo.save.bind(taskRepo);
    jest.spyOn(taskRepo, 'save').mockImplementation(((entity: unknown) => {
      boundary.savePayloads.push(entity as Record<string, unknown>);
      return (origSave as (e: unknown) => Promise<unknown>)(entity);
    }) as typeof taskRepo.save);
    const origQB = taskRepo.createQueryBuilder.bind(taskRepo);
    // TypeORM机制: Repository.createQueryBuilder()返回SelectQueryBuilder（无set()），
    // .update(Entity)会原地改expressionMap并返回新UpdateQueryBuilder实例（queryBuilderRegistry），
    // 故须包qb.update()并在其返回的新QB上包set()，才能捕获UPDATE语句真实valuesSet。
    const wrapSet = (uqb: unknown): unknown => {
      const target = uqb as Record<string, unknown> & { set?: (v: unknown) => unknown };
      if (target && typeof target.set === 'function') {
        const origSet = target.set.bind(target);
        target.set = (v: unknown) => {
          boundary.setPayloads.push(v as Record<string, unknown>);
          return origSet(v);
        };
      }
      return target;
    };
    jest.spyOn(taskRepo, 'createQueryBuilder').mockImplementation(((...args: unknown[]) => {
      const qb = origQB(...(args as [never])) as Record<string, unknown>;
      if (typeof qb.update === 'function') {
        const origUpdate = qb.update.bind(qb);
        qb.update = (...a: unknown[]) => wrapSet(origUpdate(...a));
      } else if (typeof qb.set === 'function') {
        wrapSet(qb);
      }
      return qb as ReturnType<typeof taskRepo.createQueryBuilder>;
    }) as typeof taskRepo.createQueryBuilder);

    // 主平面用户: 自建账号走真实注册/登录链（同FK集成spec惯例）
    const email = `${PROBE_TAG.toLowerCase()}-${runId}@probe.local`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password: 'Test123!@#', name: `${PROBE_TAG} user` })
      .expect(201);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: 'Test123!@#' })
      .expect(201);
    userToken = login.body.data.accessToken;
    expect(userToken).toBeDefined();

    // agent平面: 按ApiTokenGuard双形校验契约签发 agent_access 短JWT（type=agent_access ∧ sub=agent:<id>）
    agentJwt = app
      .get(JwtService)
      .sign({ sub: `agent:${SEED_AGENT_ID}`, type: 'agent_access', role: 'worker_agent', agentName: `${PROBE_TAG} agent` });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await closeApp(app);
    // env卫生: 还原TEST库指向，避免同worker进程串跑其他suite时env泄漏
    delete process.env.DB_PORT;
    delete process.env.DB_DATABASE;
  });

  /** 统一负向断言: 400 + PROGRESS_REQUIRED，且不得有服务端未处理异常（修复后禁止500路径） */
  const expectNullRejectedAs400 = (res: { status: number; body: Record<string, unknown> }): void => {
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('PROGRESS_REQUIRED');
    expect(serverErrors).toHaveLength(0); // 修复点: null 不得再穿透到DB（原500 PG 23502路径已封死）
  };

  /**
   * 响应体任务实体归一: 主平面 controller 返回裸实体 -> 全局 TransformInterceptor
   * 包一层 data；agent 平面 controller 已自带 {success,data,message} 信封 ->
   * 全局拦截器再包一层 -> body.data.data。双形兼容取真正任务实体。
   */
  const taskOf = (body: Record<string, unknown>): Record<string, unknown> => {
    const d = body?.data as Record<string, unknown> | undefined;
    return ((d && typeof d === 'object' && 'data' in d ? d.data : d) ?? {}) as Record<string, unknown>;
  };

  it('should_reject_400_progress_required_when_main_plane_POST_tasks_body_contains_progress_null', async () => {
    const title = `${PROBE_TAG}-${runId}-a-post-main-null`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title, progress: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE BUG-2026-12-27-01][a] POST /tasks progress:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
    expectNullRejectedAs400(res);

    // 负向请求零落库
    const rows: Array<{ progress: number | null }> = await ds.query(
      `SELECT progress FROM tasks WHERE title = $1`,
      [title],
    );
    expect(rows).toHaveLength(0);
  });

  it('should_reject_400_progress_required_when_main_plane_PATCH_tasks_id_body_contains_progress_null', async () => {
    // 对照组（保持原探针口径）: 常规方式建任务（不带progress）-> 201 落库 0
    const title = `${PROBE_TAG}-${runId}-b-patch-base`;
    const created = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title, description: 'probe base task' })
      .expect(201);
    const taskId = created.body.data.id as string;
    const currentVersion = created.body.data.version as number;
    expect(taskOf(created.body).progress).toBe(0);
    const rowsBase: Array<{ progress: number | null }> = await ds.query(`SELECT progress FROM tasks WHERE id = $1`, [taskId]);
    expect(rowsBase[0]?.progress).toBe(0); // 对照组实证: 缺省progress -> 落库0

    const res = await request(app.getHttpServer())
      .patch(`/api/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ expectedVersion: currentVersion, progress: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE BUG-2026-12-27-01][b] PATCH /tasks/${taskId} progress:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
    expectNullRejectedAs400(res);

    // 语句级原子性: 被拒UPDATE不得改变行（progress与version保持原值）
    const rows: Array<{ progress: number | null; version: number }> = await ds.query(
      `SELECT progress, version FROM tasks WHERE id = $1`,
      [taskId],
    );
    expect(rows[0]?.progress).toBe(0);
    expect(rows[0]?.version).toBe(currentVersion);
  });

  it('should_reject_400_progress_required_when_agent_plane_POST_agent_tasks_body_contains_progress_null', async () => {
    const title = `${PROBE_TAG}-${runId}-c-post-agent-null`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/agent/tasks')
      .set('Authorization', `Bearer ${agentJwt}`)
      .send({ title, progress: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE BUG-2026-12-27-01][c] POST /agent/tasks progress:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
    expectNullRejectedAs400(res);

    // 负向请求零落库
    const rows: Array<{ progress: number | null }> = await ds.query(
      `SELECT progress FROM tasks WHERE title = $1`,
      [title],
    );
    expect(rows).toHaveLength(0);
  });

  it('should_accept_progress_0_and_100_on_main_plane_create_and_agent_plane_create_positive_regression', async () => {
    // 正向回归: 三创建通道 progress 0/100 仍放行且落库期望值
    for (const progress of [0, 100]) {
      const titleMain = `${PROBE_TAG}-${runId}-d-post-main-${progress}`;
      const resMain = await request(app.getHttpServer())
        .post('/api/v1/tasks')
        .set('Authorization', `Bearer ${userToken}`)
        .send({ title: titleMain, progress });
      expect(resMain.status).toBe(201);
      expect(taskOf(resMain.body).progress).toBe(progress);
      const rowsMain: Array<{ progress: number | null }> = await ds.query(
        `SELECT progress FROM tasks WHERE title = $1`,
        [titleMain],
      );
      expect(rowsMain[0]?.progress).toBe(progress);

      const titleAgent = `${PROBE_TAG}-${runId}-d-post-agent-${progress}`;
      const resAgent = await request(app.getHttpServer())
        .post('/api/v1/agent/tasks')
        .set('Authorization', `Bearer ${agentJwt}`)
        .send({ title: titleAgent, progress });
      expect(resAgent.status).toBe(201);
      expect(taskOf(resAgent.body).progress).toBe(progress);
      const rowsAgent: Array<{ progress: number | null }> = await ds.query(
        `SELECT progress FROM tasks WHERE title = $1`,
        [titleAgent],
      );
      expect(rowsAgent[0]?.progress).toBe(progress);
    }
    expect(serverErrors).toHaveLength(0);
  });

  it('should_accept_progress_0_and_100_on_main_plane_patch_positive_regression', async () => {
    // 正向回归: PATCH progress 0/100 仍放行且落库期望值（乐观锁链式推进）
    const title = `${PROBE_TAG}-${runId}-e-patch-positive`;
    const created = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title })
      .expect(201);
    const taskId = created.body.data.id as string;
    let version = created.body.data.version as number;

    for (const progress of [0, 100]) {
      const res = await request(app.getHttpServer())
        .patch(`/api/v1/tasks/${taskId}`)
        .set('Authorization', `Bearer ${userToken}`)
        .send({ expectedVersion: version, progress });
      expect(res.status).toBe(200);
      expect(taskOf(res.body).progress).toBe(progress);
      version = taskOf(res.body).version as number;
      const rows: Array<{ progress: number | null }> = await ds.query(`SELECT progress FROM tasks WHERE id = $1`, [taskId]);
      expect(rows[0]?.progress).toBe(progress);
    }
    expect(serverErrors).toHaveLength(0);
  });

  it('should_prove_no_null_progress_ever_reached_persistence_boundary_and_zero_server_errors', async () => {
    // 汇总层2证据: 到达持久化边界（save()/set()）的显式 progress 值必须全为数字
    // —— null 在校验层即被拒，永不再穿透到DB（修复前路径: null -> PG 23502 -> 500）
    const allProgress = [
      ...boundary.savePayloads.map((p) => p.progress),
      ...boundary.setPayloads.map((p) => p.progress),
    ];
    const explicit = allProgress.filter((v) => v !== undefined);
    // eslint-disable-next-line no-console
    origConsoleError(
      `[PROBE BUG-2026-12-27-01][f] 持久化边界汇总: save()实参序列 progress = ${JSON.stringify(boundary.savePayloads.map((p) => p.progress))}; update set()实参序列 progress = ${JSON.stringify(boundary.setPayloads.map((p) => p.progress))}`,
    );
    expect(boundary.savePayloads.length).toBeGreaterThan(0);
    expect(explicit.length).toBeGreaterThan(0); // 正向回归确已携带显式progress触达边界
    expect(explicit.every((v) => typeof v === 'number')).toBe(true); // null永不出现
    expect(serverErrors).toHaveLength(0); // 全spec零未处理异常（修复前500路径已封死）
  });
});
