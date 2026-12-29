/**
 * BUG-2026-12-27-01 有限扩容回归spec（PM令，task平面P1）:
 * status/priority:null 显式拒绝为 400 ═══════════════════════════════════════════
 * 行为变更: 照 progress 修复（commit 1b1abb9）与 BUG-V106-01 title 先例同范式
 * （@ValidateIf((_, v) => v !== undefined) + @IsDefined），对以下3类字段补 null-guard:
 *   - CreateTaskDto.status        -> null 被 400 拒绝，含 STATUS_REQUIRED
 *   - CreateTaskDto.priority      -> null 被 400 拒绝，含 PRIORITY_REQUIRED
 *   - UpdateTaskDto.priority      -> null 被 400 拒绝，含 PRIORITY_REQUIRED
 *   - CreateAgentTaskDto.priority -> null 被 400 拒绝，含 PRIORITY_REQUIRED
 * （UpdateTaskDto.status 不在此列: §4.4 presence本身即违约，仍由
 *   StatusImmutableHereConstraint -> 400 TASK_STATUS_IMMUTABLE_HERE，本spec仅回归确认。）
 *
 * 语义保留（可选回归）:
 *   - 缺省（undefined）仍放行: CreateTaskDto -> 实体默认 todo/medium；UpdateTaskDto
 *     合法 partial update（不带priority合法）；CreateAgentTaskDto -> 默认 medium
 *   - 合法枚举值（如 priority 'high'、status 'in_progress'）仍放行并正确落库
 *   - 非法枚举值仍 400（@IsEnum 未被误伤）
 *
 * 覆盖层级（同 bug-2026-12-27-01-progress-null.probe.spec.ts 惯例）:
 *   层1 校验层: 镜像 src/main.ts 的 ValidationPipe（whitelist+forbidNonWhitelisted+
 *              transform+enableImplicitConversion:false）直证 null 被拒且含对应码、
 *              缺省/合法值放行、非法枚举仍拒（确定性，不依赖DB）。
 *   层3 HTTP端到端(真库): AppModule + 真 ValidationPipe + TEST库(5433/agent_task_test)，
 *              实证 POST /tasks(status:null / priority:null)、PATCH /tasks/:id(priority:null)、
 *              POST /agent/tasks(priority:null) 四负向场景稳定 400 + 对应码，
 *              负向请求零落库、PATCH 行不被污染；正向回归缺省/合法值各通道通过并落库期望值。
 *
 * 红线合规: 仅打 TEST 库（5433/agent_task_test），零触碰 PROD(3001/5432/5434)。
 *           产生的任务行带 `PROBE-BUG-EXP-2026-12-27-01-<runId>` 前缀留痕审计（不删行）。
 */
import { Test } from '@nestjs/testing';
import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { CreateTaskDto, UpdateTaskDto } from '../../src/modules/task/dto/task.dto';
import { CreateAgentTaskDto } from '../../src/modules/agent-api/dto/agent-task.dto';
import { closeApp } from '../helpers/app-teardown';

/** 层1: 校验管道必须逐项镜像 src/main.ts 全局 ValidationPipe（含显式钉死的隐式转换开关） */
const prodPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: false },
});

const PROBE_TAG = 'PROBE-BUG-EXP-2026-12-27-01';
const TEST_DB: Record<string, string> = { DB_PORT: '5433', DB_DATABASE: 'agent_task_test' };

/** TEST库种子agent（worker_agent/ONLINE，与探针spec的 ...001 分桶: AgentRateLimitGuard 按agent身份在Redis
 * 计数（写10次/60s），独立身份隔离跨suite/跨次运行的共享窗口，防probe正向回归被429污染（测试隔离性）。
 * 2026-12-27 P3规范化后RFC v4格式（scripts/migrate-seed-uuids.js）。 */
const SEED_AGENT_ID = 'b0000000-0000-4000-8000-000000000003';

describe(`BUG-2026-12-27-01 扩容: status/priority:null 显式拒绝400（STATUS_REQUIRED/PRIORITY_REQUIRED） ${PROBE_TAG}`, () => {
  // ─── 层1: 校验层实证（确定性，不依赖DB） ───
  describe('层1 校验层: null被拒（对应*_REQUIRED码），缺省/合法值放行，非法枚举仍拒', () => {
    const transformAs = (metatype: unknown, payload: unknown) =>
      prodPipe.transform(payload, { type: 'body', metatype: metatype as never });

    const captureRejection = async (metatype: unknown, payload: unknown): Promise<BadRequestException> =>
      (await transformAs(metatype, payload).catch((e: unknown) => e)) as BadRequestException;

    // ── 负向4场景 ──
    it('should_reject_status_null_with_400_status_required_when_main_plane_CreateTaskDto', async () => {
      const err = await captureRejection(CreateTaskDto, { title: `${PROBE_TAG}-l1`, status: null });
      expect(err).toBeInstanceOf(BadRequestException);
      // eslint-disable-next-line no-console
      console.log(`[PROBE EXP][L1] POST /tasks 层: status:null -> 400 body=${JSON.stringify(err.getResponse())}`);
      expect(JSON.stringify(err.getResponse())).toContain('STATUS_REQUIRED');
    });

    it('should_reject_priority_null_with_400_priority_required_when_main_plane_CreateTaskDto', async () => {
      const err = await captureRejection(CreateTaskDto, { title: `${PROBE_TAG}-l1`, priority: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain('PRIORITY_REQUIRED');
    });

    it('should_reject_priority_null_with_400_priority_required_when_main_plane_UpdateTaskDto', async () => {
      const err = await captureRejection(UpdateTaskDto, { expectedVersion: 1, priority: null });
      expect(err).toBeInstanceOf(BadRequestException);
      // eslint-disable-next-line no-console
      console.log(`[PROBE EXP][L1] PATCH /tasks/:id 层: priority:null -> 400 body=${JSON.stringify(err.getResponse())}`);
      expect(JSON.stringify(err.getResponse())).toContain('PRIORITY_REQUIRED');
    });

    it('should_reject_priority_null_with_400_priority_required_when_agent_plane_CreateAgentTaskDto', async () => {
      const err = await captureRejection(CreateAgentTaskDto, { title: `${PROBE_TAG}-l1`, priority: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain('PRIORITY_REQUIRED');
    });

    // ── 可选语义回归: 缺省（undefined）仍放行 ──
    it('should_still_allow_absent_status_and_priority_on_all_dtos_optional_semantics_preserved', async () => {
      await expect(transformAs(CreateTaskDto, { title: 'x' })).resolves.toBeDefined();
      await expect(transformAs(UpdateTaskDto, { expectedVersion: 1 })).resolves.toBeDefined();
      await expect(transformAs(CreateAgentTaskDto, { title: 'x' })).resolves.toBeDefined();
    });

    // ── 合法值仍放行 ──
    it('should_still_accept_legal_enum_status_and_priority_on_all_dtos', async () => {
      await expect(
        transformAs(CreateTaskDto, { title: 'x', status: 'in_progress', priority: 'high' }),
      ).resolves.toBeDefined();
      await expect(transformAs(UpdateTaskDto, { expectedVersion: 1, priority: 'urgent' })).resolves.toBeDefined();
      await expect(transformAs(CreateAgentTaskDto, { title: 'x', priority: 'low' })).resolves.toBeDefined();
    });

    // ── 反向对照: @IsEnum 未被误伤 ──
    it('should_still_reject_illegal_enum_values_proving_is_enum_retained_on_both_planes', async () => {
      await expect(transformAs(CreateTaskDto, { title: 'x', status: 'not_a_status' })).rejects.toThrow();
      await expect(transformAs(CreateTaskDto, { title: 'x', priority: 'not_a_priority' })).rejects.toThrow();
      await expect(transformAs(UpdateTaskDto, { expectedVersion: 1, priority: 'not_a_priority' })).rejects.toThrow();
      await expect(transformAs(CreateAgentTaskDto, { title: 'x', priority: 'not_a_priority' })).rejects.toThrow();
    });

    // ── 边界认知回归: PATCH status:null 仍走 §4.4 immutability 路径（非本扩容改动点） ──
    it('should_still_reject_patch_status_presence_via_immutable_constraint_44_contract_unchanged', async () => {
      const err = await captureRejection(UpdateTaskDto, { expectedVersion: 1, status: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain('TASK_STATUS_IMMUTABLE_HERE');
    });
  });

  // ─── 层3: 真库端到端回归 ───
  let app: INestApplication;
  let ds: DataSource;
  let userToken: string;
  let agentJwt: string;
  const runId = Date.now();
  /** 服务端未处理异常捕获（负向预期: 扩容后四场景必须零500） */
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

    // 服务端500捕获（passthrough spy）: 全spec必须零未处理异常
    origConsoleError = console.error;
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (args[0] === 'Unhandled exception:' && args.length > 1) serverErrors.push(args[1]);
      return (origConsoleError as (...a: unknown[]) => void)(...args);
    });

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

  /** 响应体任务实体归一（双形信封兼容，同探针spec taskOf） */
  const taskOf = (body: Record<string, unknown>): Record<string, unknown> => {
    const d = body?.data as Record<string, unknown> | undefined;
    return ((d && typeof d === 'object' && 'data' in d ? d.data : d) ?? {}) as Record<string, unknown>;
  };

  // ── 负向4场景 ──

  it('should_reject_400_status_required_when_main_plane_POST_tasks_body_contains_status_null', async () => {
    const title = `${PROBE_TAG}-${runId}-a-main-status-null`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title, status: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE EXP][a] POST /tasks status:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('STATUS_REQUIRED');
    expect(serverErrors).toHaveLength(0); // null不得再穿透到DB（原500路径已封死）
    // 负向请求零落库
    const rows: Array<{ id: string }> = await ds.query(`SELECT id FROM tasks WHERE title = $1`, [title]);
    expect(rows).toHaveLength(0);
  });

  it('should_reject_400_priority_required_when_main_plane_POST_tasks_body_contains_priority_null', async () => {
    const title = `${PROBE_TAG}-${runId}-b-main-priority-null`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title, priority: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE EXP][b] POST /tasks priority:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('PRIORITY_REQUIRED');
    expect(serverErrors).toHaveLength(0);
    const rows: Array<{ id: string }> = await ds.query(`SELECT id FROM tasks WHERE title = $1`, [title]);
    expect(rows).toHaveLength(0);
  });

  it('should_reject_400_priority_required_when_main_plane_PATCH_tasks_id_body_contains_priority_null', async () => {
    // 常规方式建任务作对照组 -> PATCH携priority:null 必须被拒且行不被污染
    const title = `${PROBE_TAG}-${runId}-c-patch-base`;
    const created = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title })
      .expect(201);
    const taskId = created.body.data.id as string;
    const currentVersion = created.body.data.version as number;
    expect(taskOf(created.body).priority).toBe('medium'); // 缺省priority -> 落库默认medium

    const res = await request(app.getHttpServer())
      .patch(`/api/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ expectedVersion: currentVersion, priority: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE EXP][c] PATCH /tasks/${taskId} priority:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('PRIORITY_REQUIRED');
    expect(serverErrors).toHaveLength(0);

    // 语句级原子性: 被拒UPDATE不得改变行（priority与version保持原值）
    const rows: Array<{ priority: string; version: number }> = await ds.query(
      `SELECT priority, version FROM tasks WHERE id = $1`,
      [taskId],
    );
    expect(rows[0]?.priority).toBe('medium');
    expect(rows[0]?.version).toBe(currentVersion);
  });

  it('should_reject_400_priority_required_when_agent_plane_POST_agent_tasks_body_contains_priority_null', async () => {
    const title = `${PROBE_TAG}-${runId}-d-agent-priority-null`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/agent/tasks')
      .set('Authorization', `Bearer ${agentJwt}`)
      .send({ title, priority: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE EXP][d] POST /agent/tasks priority:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('PRIORITY_REQUIRED');
    expect(serverErrors).toHaveLength(0);
    const rows: Array<{ id: string }> = await ds.query(`SELECT id FROM tasks WHERE title = $1`, [title]);
    expect(rows).toHaveLength(0);
  });

  // ── 正向回归: 缺省与合法值 ──

  it('should_apply_entity_defaults_when_status_priority_absent_on_both_create_planes', async () => {
    // 缺省语义回归: 不带status/priority -> 实体默认 todo/medium 正常落库
    const titleMain = `${PROBE_TAG}-${runId}-e-main-defaults`;
    const resMain = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title: titleMain });
    expect(resMain.status).toBe(201);
    expect(taskOf(resMain.body).status).toBe('todo');
    expect(taskOf(resMain.body).priority).toBe('medium');
    const rowsMain: Array<{ status: string; priority: string }> = await ds.query(
      `SELECT status, priority FROM tasks WHERE title = $1`,
      [titleMain],
    );
    expect(rowsMain[0]).toEqual({ status: 'todo', priority: 'medium' });

    const titleAgent = `${PROBE_TAG}-${runId}-e-agent-defaults`;
    const resAgent = await request(app.getHttpServer())
      .post('/api/v1/agent/tasks')
      .set('Authorization', `Bearer ${agentJwt}`)
      .send({ title: titleAgent });
    expect(resAgent.status).toBe(201);
    expect(taskOf(resAgent.body).priority).toBe('medium');
    const rowsAgent: Array<{ priority: string }> = await ds.query(`SELECT priority FROM tasks WHERE title = $1`, [
      titleAgent,
    ]);
    expect(rowsAgent[0]?.priority).toBe('medium');
    expect(serverErrors).toHaveLength(0);
  });

  it('should_accept_legal_status_and_priority_values_and_persist_them_on_all_channels', async () => {
    // 合法值回归: 合法枚举值仍放行并正确落库（create双平面 + patch + agent create）
    const titleMain = `${PROBE_TAG}-${runId}-f-main-legal`;
    const resMain = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title: titleMain, status: 'in_progress', priority: 'high' });
    expect(resMain.status).toBe(201);
    expect(taskOf(resMain.body).status).toBe('in_progress');
    expect(taskOf(resMain.body).priority).toBe('high');
    const taskId = taskOf(resMain.body).id as string;
    const version = taskOf(resMain.body).version as number;
    const rowsMain: Array<{ status: string; priority: string }> = await ds.query(
      `SELECT status, priority FROM tasks WHERE title = $1`,
      [titleMain],
    );
    expect(rowsMain[0]).toEqual({ status: 'in_progress', priority: 'high' });

    // PATCH 带合法priority仍放行（partial update语义保留）
    const resPatch = await request(app.getHttpServer())
      .patch(`/api/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ expectedVersion: version, priority: 'urgent' });
    expect(resPatch.status).toBe(200);
    expect(taskOf(resPatch.body).priority).toBe('urgent');
    const rowsPatch: Array<{ priority: string }> = await ds.query(`SELECT priority FROM tasks WHERE id = $1`, [taskId]);
    expect(rowsPatch[0]?.priority).toBe('urgent');

    // agent平面带合法priority仍放行
    const titleAgent = `${PROBE_TAG}-${runId}-f-agent-legal`;
    const resAgent = await request(app.getHttpServer())
      .post('/api/v1/agent/tasks')
      .set('Authorization', `Bearer ${agentJwt}`)
      .send({ title: titleAgent, priority: 'low' });
    expect(resAgent.status).toBe(201);
    expect(taskOf(resAgent.body).priority).toBe('low');
    const rowsAgent: Array<{ priority: string }> = await ds.query(`SELECT priority FROM tasks WHERE title = $1`, [
      titleAgent,
    ]);
    expect(rowsAgent[0]?.priority).toBe('low');
    expect(serverErrors).toHaveLength(0);
  });

  it('should_prove_zero_server_errors_across_whole_spec', () => {
    // 汇总: 全spec零未处理异常（扩容前null穿透500路径在四通道均已封死）
    expect(serverErrors).toHaveLength(0);
  });
});
