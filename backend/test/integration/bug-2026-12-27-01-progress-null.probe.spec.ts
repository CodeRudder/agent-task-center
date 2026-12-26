/**
 * BUG-2026-12-27-01 探针单测（实证）: progress:null 的实际行为
 * ═══════════════════════════════════════════════════════════════
 * 目的: BUG-2026-12-27-01 —— 两平面 body 显式携带 progress:null 的真实行为未知。
 * 已知线索（静态面）:
 *   - 主平面 CreateTaskDto/UpdateTaskDto 与 agent 平面 CreateAgentTaskDto 的 progress
 *     均为 @IsOptional + @IsInt @Min(0) @Max(100)，class-validator @IsOptional 对
 *     null 跳过全部校验（预期 null 直接放行且保持 null）
 *   - 实体 task.entity.ts: `@Column({ name:'progress', type:'int', default:0 })`
 *   - DB 迁移: `progress integer DEFAULT 0 NOT NULL`（TEST库 5433/agent_task_test 已实证
 *     information_schema.columns: is_nullable=NO, column_default=0）
 *   - 推测: 显式 null 走 TypeORM 插入/更新触发 NOT NULL 约束 → QueryFailedError → 500;
 *     但实体 default:0 未必豁免（default 仅在属性为 undefined 时生效）——需实证。
 *
 * 探针设计（只读实证，零生产代码改动）:
 *   层1 校验层: 用镜像 src/main.ts 的 ValidationPipe（whitelist+forbidNonWhitelisted+
 *              transform+enableImplicitConversion:false）直接 transform 三张 DTO，
 *              实证 null 是否放行、放行后在 DTO 上是 null 还是别的。
 *   层2 服务→持久化边界: passthrough spy 捕获 taskRepository.save() 实参与
 *              update QueryBuilder.set() 实参，实证到达持久化层的 progress 值。
 *   层3 HTTP端到端(真库): AppModule + 真 ValidationPipe + TEST库(5433/agent_task_test)，
 *              实证 POST /tasks、PATCH /tasks/:id、POST /agent/tasks 三场景最终
 *              HTTP 结果（201/400/500）与落库值/错误类型。
 *
 * 红线合规: 仅打 TEST 库（5433/agent_task_test，同 test/integration/comment-notify-fk
 *           已在档先例），零触碰 PROD(3001/5432/5434)。产生的任务行带
 *           `PROBE-BUG-2026-12-27-01-<runId>` 前缀留痕审计（遵循"禁再追加清理"红线，不删行）。
 *
 * 断言口径: 按"记录当前实际行为"编写 —— 断言钉住当前真实行为（非理想行为），
 *           并以 console 输出 [PROBE BUG-2026-12-27-01] 结构化证据行供报告引用。
 */
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource, QueryFailedError } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { CreateTaskDto, UpdateTaskDto } from '../../src/modules/task/dto/task.dto';
import { CreateAgentTaskDto } from '../../src/modules/agent-api/dto/agent-task.dto';
import { Task } from '../../src/modules/task/entities/task.entity';

/** 层1: 校验管道必须逐项镜像 src/main.ts 全局 ValidationPipe（含显式钉死的隐式转换开关） */
const prodPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: false },
});

const PROBE_TAG = 'PROBE-BUG-2026-12-27-01';
const TEST_DB: Record<string, string> = { DB_PORT: '5433', DB_DATABASE: 'agent_task_test' };

/** TEST库种子agent（worker_agent 含 task:create，同FK集成spec的种子约定） */
const SEED_AGENT_ID = 'b0000000-0000-0000-0000-000000000001';

describe(`BUG-2026-12-27-01 progress:null 探针（实证两平面实际行为） ${PROBE_TAG}`, () => {
  // ─── 层1: 校验层实证（确定性，不依赖DB） ───
  describe('层1 校验层: @IsOptional 对 null 的真实放行行为', () => {
    const transformAs = (metatype: unknown, payload: unknown) =>
      prodPipe.transform(payload, { type: 'body', metatype: metatype as never });

    it('should_skip_validation_and_keep_null_when_main_plane_CreateTaskDto_body_has_progress_null', async () => {
      const dto = (await transformAs(CreateTaskDto, { title: `${PROBE_TAG}-l1`, progress: null })) as CreateTaskDto;
      // eslint-disable-next-line no-console
      console.log(`[PROBE BUG-2026-12-27-01][L1] POST /tasks 层: progress:null 通过校验, DTO.progress = ${JSON.stringify(dto.progress)}`);
      expect(dto.progress).toBeNull(); // 实证: null 被放行且保持 null（未被剥离/未填默认0）
    });

    it('should_skip_validation_and_keep_null_when_main_plane_UpdateTaskDto_body_has_progress_null', async () => {
      const dto = (await transformAs(UpdateTaskDto, { expectedVersion: 1, progress: null })) as UpdateTaskDto;
      // eslint-disable-next-line no-console
      console.log(`[PROBE BUG-2026-12-27-01][L1] PATCH /tasks/:id 层: progress:null 通过校验, DTO.progress = ${JSON.stringify(dto.progress)}`);
      expect(dto.progress).toBeNull();
      expect(dto.expectedVersion).toBe(1);
    });

    it('should_skip_validation_and_keep_null_when_agent_plane_CreateAgentTaskDto_body_has_progress_null', async () => {
      const dto = (await transformAs(CreateAgentTaskDto, { title: `${PROBE_TAG}-l1`, progress: null })) as CreateAgentTaskDto;
      // eslint-disable-next-line no-console
      console.log(`[PROBE BUG-2026-12-27-01][L1] POST /agent/tasks 层: progress:null 通过校验, DTO.progress = ${JSON.stringify(dto.progress)}`);
      expect(dto.progress).toBeNull();
    });

    it('should_still_reject_out_of_range_progress_when_pipe_meets_numeric_boundary_on_both_planes', async () => {
      // 反向对照: 同一管道下越界值仍须400 —— 证明放行 null 是 @IsOptional 语义而非管道失效
      for (const bad of [-1, 101]) {
        await expect(transformAs(CreateTaskDto, { title: 'x', progress: bad })).rejects.toThrow();
        await expect(transformAs(CreateAgentTaskDto, { title: 'x', progress: bad })).rejects.toThrow();
      }
    });
  });

  // ─── 层2+层3: 真库端到端实证 ───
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
  /** 服务端未处理异常捕获（HttpExceptionFilter 对非 HttpException 走 console.error('Unhandled exception:', exc)） */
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

    // 服务端500错误捕获: passthrough spy（保留原始输出便于CI留痕）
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
    await app.close();
    // env卫生: 还原TEST库指向，避免同worker进程串跑其他suite时env泄漏
    delete process.env.DB_PORT;
    delete process.env.DB_DATABASE;
  });

  const lastServerError = (): unknown => serverErrors[serverErrors.length - 1];

  it('should_record_actual_http_behavior_when_main_plane_POST_tasks_body_contains_progress_null', async () => {
    const title = `${PROBE_TAG}-${runId}-a-post-main`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title, progress: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE BUG-2026-12-27-01][a] POST /tasks progress:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);

    // 记录口径: 断言当前真实行为之一，错误类型/落库值分层取证
    if (res.status === 201) {
      const rows: Array<{ progress: number | null }> = await ds.query(
        `SELECT progress FROM tasks WHERE title = $1 ORDER BY created_at DESC LIMIT 1`,
        [title],
      );
      // eslint-disable-next-line no-console
      origConsoleError(`[PROBE BUG-2026-12-27-01][a] 201落库值 progress = ${JSON.stringify(rows[0]?.progress)}; save()边界实参 progress = ${JSON.stringify(boundary.savePayloads.at(-1)?.progress)}`);
      expect(rows.length).toBe(1);
      expect([0, null]).toContain(rows[0].progress);
    } else if (res.status === 500) {
      const err = lastServerError();
      const qfe = err as QueryFailedError & { code?: string; driverError?: { message?: string } };
      // eslint-disable-next-line no-console
      origConsoleError(`[PROBE BUG-2026-12-27-01][a] 500错误类型 = ${err?.constructor?.name} code=${qfe.code} driverMessage=${(qfe.driverError?.message ?? '').slice(0, 120)}`);
      expect(err).toBeInstanceOf(QueryFailedError);
      expect(qfe.code).toBe('23502'); // PostgreSQL not_null_violation
      expect(JSON.stringify(qfe.driverError?.message ?? '')).toContain('progress');
    } else {
      // eslint-disable-next-line no-console
      origConsoleError(`[PROBE BUG-2026-12-27-01][a] 校验层拒绝: ${JSON.stringify(res.body)}`);
      expect(res.status).toBe(400);
    }
    expect([201, 400, 500]).toContain(res.status);
  });

  it('should_record_actual_http_behavior_when_main_plane_PATCH_tasks_id_body_contains_progress_null', async () => {
    // 前置: 常规方式建任务（不带progress），拿id与当前version
    const title = `${PROBE_TAG}-${runId}-b-patch-main`;
    const created = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title, description: 'probe base task' })
      .expect(201);
    const taskId = created.body.data.id as string;
    const currentVersion = created.body.data.version as number;
    const progressBefore = created.body.data.progress;

    const res = await request(app.getHttpServer())
      .patch(`/api/v1/tasks/${taskId}`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ expectedVersion: currentVersion, progress: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE BUG-2026-12-27-01][b] PATCH /tasks/${taskId} progress:null => HTTP ${res.status} body=${JSON.stringify(res.body)}; set()边界实参 = ${JSON.stringify(boundary.setPayloads.at(-1))}`);

    if (res.status === 200) {
      const rows: Array<{ progress: number | null }> = await ds.query(`SELECT progress FROM tasks WHERE id = $1`, [taskId]);
      // eslint-disable-next-line no-console
      origConsoleError(`[PROBE BUG-2026-12-27-01][b] 200落库值 progress = ${JSON.stringify(rows[0]?.progress)}`);
      expect(rows[0]?.progress).not.toBeNull();
    } else if (res.status === 500) {
      const err = lastServerError();
      const qfe = err as QueryFailedError & { code?: string; driverError?: { message?: string } };
      // eslint-disable-next-line no-console
      origConsoleError(`[PROBE BUG-2026-12-27-01][b] 500错误类型 = ${err?.constructor?.name} code=${qfe.code} driverMessage=${(qfe.driverError?.message ?? '').slice(0, 120)}`);
      expect(err).toBeInstanceOf(QueryFailedError);
      expect(qfe.code).toBe('23502');
      // 语句级原子性: 失败UPDATE不得改变行
      const rows: Array<{ progress: number | null; version: number }> = await ds.query(
        `SELECT progress, version FROM tasks WHERE id = $1`,
        [taskId],
      );
      expect(rows[0]?.progress).toBe(progressBefore);
      expect(rows[0]?.version).toBe(currentVersion);
    } else {
      // eslint-disable-next-line no-console
      origConsoleError(`[PROBE BUG-2026-12-27-01][b] 校验层拒绝: ${JSON.stringify(res.body)}`);
      expect(res.status).toBe(400);
    }
    expect([200, 400, 500]).toContain(res.status);
  });

  it('should_record_actual_http_behavior_when_agent_plane_POST_agent_tasks_body_contains_progress_null', async () => {
    const title = `${PROBE_TAG}-${runId}-c-post-agent`;
    const res = await request(app.getHttpServer())
      .post('/api/v1/agent/tasks')
      .set('Authorization', `Bearer ${agentJwt}`)
      .send({ title, progress: null });
    // eslint-disable-next-line no-console
    origConsoleError(`[PROBE BUG-2026-12-27-01][c] POST /agent/tasks progress:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);

    if (res.status === 201) {
      const rows: Array<{ progress: number | null }> = await ds.query(
        `SELECT progress FROM tasks WHERE title = $1 ORDER BY created_at DESC LIMIT 1`,
        [title],
      );
      // eslint-disable-next-line no-console
      origConsoleError(`[PROBE BUG-2026-12-27-01][c] 201落库值 progress = ${JSON.stringify(rows[0]?.progress)}`);
      expect(rows.length).toBe(1);
      expect([0, null]).toContain(rows[0].progress);
    } else if (res.status === 500) {
      const err = lastServerError();
      const qfe = err as QueryFailedError & { code?: string; driverError?: { message?: string } };
      // eslint-disable-next-line no-console
      origConsoleError(`[PROBE BUG-2026-12-27-01][c] 500错误类型 = ${err?.constructor?.name} code=${qfe.code} driverMessage=${(qfe.driverError?.message ?? '').slice(0, 120)}`);
      expect(err).toBeInstanceOf(QueryFailedError);
      expect(qfe.code).toBe('23502');
    } else {
      // eslint-disable-next-line no-console
      origConsoleError(`[PROBE BUG-2026-12-27-01][c] 校验/守卫层拒绝: ${JSON.stringify(res.body)}`);
      expect(res.status).toBe(400);
    }
    expect([201, 400, 500]).toContain(res.status);
  });

  it('should_expose_persistence_boundary_payloads_for_bug_report_evidence', async () => {
    // 汇总层2证据: 到达持久化层的 progress 值（与层3 HTTP结果互证）
    const saveProgresses = boundary.savePayloads.map((p) => p.progress);
    const setProgresses = boundary.setPayloads.map((p) => p.progress);
    // eslint-disable-next-line no-console
    origConsoleError(
      `[PROBE BUG-2026-12-27-01][d] 持久化边界汇总: save()实参序列 progress = ${JSON.stringify(saveProgresses)}; update set()实参序列 progress = ${JSON.stringify(setProgresses)}`,
    );
    // 本spec至少触达一次save（a/b/c链路必经）且全部带显式progress键（null或数字）
    expect(boundary.savePayloads.length).toBeGreaterThan(0);
    expect(saveProgresses.some((v) => v === null || typeof v === 'number')).toBe(true);
  });
});
