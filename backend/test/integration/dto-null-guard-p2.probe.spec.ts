/**
 * P2面修复·批1 探针/回归spec（执行卡 P2-null-guard-execution-card-dev2-2026-12-27 §一/§二）:
 * UpdateDTO 显式 null 拒收为 400 —— 4端点9字段 + task-dependency 守卫收紧
 * ══════════════════════════════════════════════════════════════════════
 * 行为变更（PM令·批1，照 progress/title 先例范式 @ValidateIf+@IsDefined）:
 *   PATCH /notifications/:id              UpdateNotificationDto.title                        -> TITLE_REQUIRED
 *   PATCH /tasks/:taskId/subtasks/:id     UpdateSubtaskDto.title/sortOrder/completed         -> TITLE_REQUIRED/SORT_ORDER_REQUIRED/COMPLETED_REQUIRED
 *   PATCH /tasks/:taskId/dependencies/:id UpdateTaskDependencyDto.dependencyType/isBlocking/autoResolve -> DEPENDENCY_TYPE_REQUIRED/IS_BLOCKING_REQUIRED/AUTO_RESOLVE_REQUIRED
 *   PUT /projects/:id                     UpdateProjectDto.name/status                       -> NAME_REQUIRED/STATUS_REQUIRED
 * （批2 PartialType类 / 批3 Create面 不在本spec范围，后续批次在本文件追加行。）
 *
 * 每字段4断言（执行卡§二）:
 *   1. 拒null:   显式 {"field":null} -> 400 + body含 XXX_REQUIRED（禁500/PG23502）
 *   2. 零污染:   400时 DB行不被改写（真库断言 field+updated_at 不变）
 *   3. 缺省回归: 不传该字段 -> 200 原行为不变（可选语义保留）
 *   4. 类型守恒: 合法值（completed:false、sortOrder:0、dependencyType合法枚举等）仍通过并落库
 * 层1 校验层: 镜像 src/main.ts ValidationPipe（whitelist+forbidNonWhitelisted+transform+
 *             enableImplicitConversion:false），表驱动直证 null拒/缺省放行/合法放行/类型校验未误伤。
 * 层3 真库HTTP: AppModule + 真 ValidationPipe + TEST库(5433/agent_task_test) 进程内 supertest。
 *
 * 红线合规: 仅打 TEST 库（5433/agent_task_test），零触碰 PROD(3001/5432/5434)。
 *           留痕统一 `PROBE-DTO-NULL-P2-<runId>` 前缀（禁再追加清理，不删行）。
 * 测试隔离: THROTTLE_LIMIT 环境抬升（仅本进程test env），防用户面全局限流10/min误伤高频断言
 *           （同null-expansion防429思路）；生产默认阈值不变。
 *           TEST容器(3102)为旧镜像bfa27ff，不含本次改动——本spec以进程内e2e为准，与容器无关。
 */
import { Test } from '@nestjs/testing';
import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { UpdateNotificationDto } from '../../src/modules/notification/dto/notification.dto';
import { UpdateSubtaskDto } from '../../src/modules/task/dto/subtask.dto';
import { UpdateTaskDependencyDto } from '../../src/modules/task/dto/task-dependency.dto';
import { UpdateProjectDto } from '../../src/modules/project/dto/update-project.dto';
import { Notification, NotificationType } from '../../src/modules/notification/entities/notification.entity';

/** 层1: 校验管道必须逐项镜像 src/main.ts 全局 ValidationPipe（含显式钉死的隐式转换开关） */
const prodPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: false },
});

const PROBE_TAG = 'PROBE-DTO-NULL-P2';
const TEST_ENV: Record<string, string> = {
  DB_PORT: '5433',
  DB_DATABASE: 'agent_task_test',
  THROTTLE_LIMIT: '1000', // 测试进程env抬升限流阈值，防用户面10/min误伤（生产默认不变）
};

/** 批1字段用例表（驱动层1校验断言与层3的列名/合法值映射；pre=可选预置值，用于证伪值合法落库） */
const FIELD_CASES: Record<string, Array<{ field: string; code: string; col: string; legal: unknown; pre: unknown }>> = {
  notification: [
    { field: 'title', code: 'TITLE_REQUIRED', col: 'title', legal: `${PROBE_TAG}-legal-title`, pre: undefined },
  ],
  subtask: [
    { field: 'title', code: 'TITLE_REQUIRED', col: 'title', legal: `${PROBE_TAG}-legal-title`, pre: undefined },
    { field: 'sortOrder', code: 'SORT_ORDER_REQUIRED', col: 'sort_order', legal: 0, pre: 3 },
    { field: 'completed', code: 'COMPLETED_REQUIRED', col: 'completed', legal: false, pre: true },
  ],
  dependency: [
    { field: 'dependencyType', code: 'DEPENDENCY_TYPE_REQUIRED', col: 'dependency_type', legal: 'related', pre: undefined },
    { field: 'isBlocking', code: 'IS_BLOCKING_REQUIRED', col: 'is_blocking', legal: true, pre: false },
    { field: 'autoResolve', code: 'AUTO_RESOLVE_REQUIRED', col: 'auto_resolve', legal: false, pre: true },
  ],
  project: [
    { field: 'name', code: 'NAME_REQUIRED', col: 'name', legal: `${PROBE_TAG}-legal-name`, pre: undefined },
    { field: 'status', code: 'STATUS_REQUIRED', col: 'status', legal: 'active', pre: 'archived' },
  ],
};

type FieldCase = { field: string; code: string; col: string; legal: unknown; pre: unknown };

describe(`P2批1 DTO null拒收（4端点9字段 *_REQUIRED） ${PROBE_TAG}`, () => {
  // ─── 层1: 校验层实证（确定性，不依赖DB，表驱动it.each） ───
  describe('层1 校验层: null被拒（*_REQUIRED码），缺省/合法值放行，类型校验未误伤', () => {
    const transformAs = (metatype: unknown, payload: unknown) =>
      prodPipe.transform(payload, { type: 'body', metatype: metatype as never });

    const captureRejection = async (metatype: unknown, payload: unknown): Promise<BadRequestException> =>
      (await transformAs(metatype, payload).catch((e: unknown) => e)) as BadRequestException;

    describe('P2B1-1 UpdateNotificationDto (PATCH /notifications/:id)', () => {
      it.each(FIELD_CASES.notification)('拒null: $field -> 400 含$code', async ({ field, code }) => {
        const err = await captureRejection(UpdateNotificationDto, { [field]: null });
        expect(err).toBeInstanceOf(BadRequestException);
        expect(JSON.stringify(err.getResponse())).toContain(code);
      });
      it.each(FIELD_CASES.notification)('缺省回归: 不传$field 仍放行', async ({ field }) => {
        const payload: Record<string, unknown> = { content: 'keep-optional' };
        delete payload[field];
        await expect(transformAs(UpdateNotificationDto, payload)).resolves.toBeDefined();
      });
      it.each(FIELD_CASES.notification)('类型守恒: $field=$legal 仍放行', async ({ field, legal }) => {
        await expect(transformAs(UpdateNotificationDto, { [field]: legal })).resolves.toBeDefined();
      });
      it('反向对照: 类型校验未被误伤（title非字符串仍拒）', async () => {
        await expect(transformAs(UpdateNotificationDto, { title: 123 })).rejects.toThrow();
      });
    });

    describe('P2B1-2 UpdateSubtaskDto (PATCH /tasks/:taskId/subtasks/:id)', () => {
      it.each(FIELD_CASES.subtask)('拒null: $field -> 400 含$code', async ({ field, code }) => {
        const err = await captureRejection(UpdateSubtaskDto, { [field]: null });
        expect(err).toBeInstanceOf(BadRequestException);
        expect(JSON.stringify(err.getResponse())).toContain(code);
      });
      it.each(FIELD_CASES.subtask)('缺省回归: 不传$field 仍放行', async ({ field }) => {
        const payload: Record<string, unknown> = { description: 'keep-optional' };
        delete payload[field];
        await expect(transformAs(UpdateSubtaskDto, payload)).resolves.toBeDefined();
      });
      it.each(FIELD_CASES.subtask)('类型守恒: $field=$legal 仍放行', async ({ field, legal }) => {
        await expect(transformAs(UpdateSubtaskDto, { [field]: legal })).resolves.toBeDefined();
      });
      it('反向对照: 类型校验未被误伤（title非字符串/sortOrder非整数/completed非布尔仍拒）', async () => {
        await expect(transformAs(UpdateSubtaskDto, { title: 123 })).rejects.toThrow();
        await expect(transformAs(UpdateSubtaskDto, { sortOrder: 1.5 })).rejects.toThrow();
        await expect(transformAs(UpdateSubtaskDto, { completed: 'yes' })).rejects.toThrow();
      });
    });

    describe('P2B1-3 UpdateTaskDependencyDto (PATCH /tasks/:taskId/dependencies/:id)', () => {
      it.each(FIELD_CASES.dependency)('拒null: $field -> 400 含$code', async ({ field, code }) => {
        const err = await captureRejection(UpdateTaskDependencyDto, { [field]: null });
        expect(err).toBeInstanceOf(BadRequestException);
        expect(JSON.stringify(err.getResponse())).toContain(code);
      });
      it.each(FIELD_CASES.dependency)('缺省回归: 不传$field 仍放行', async ({ field }) => {
        const payload: Record<string, unknown> = { resolveAfterHours: 24 };
        delete payload[field];
        await expect(transformAs(UpdateTaskDependencyDto, payload)).resolves.toBeDefined();
      });
      it.each(FIELD_CASES.dependency)('类型守恒: $field=$legal 仍放行', async ({ field, legal }) => {
        await expect(transformAs(UpdateTaskDependencyDto, { [field]: legal })).resolves.toBeDefined();
      });
      it('反向对照: 类型校验未被误伤（非法枚举/非布尔仍拒）', async () => {
        await expect(transformAs(UpdateTaskDependencyDto, { dependencyType: 'not_a_type' })).rejects.toThrow();
        await expect(transformAs(UpdateTaskDependencyDto, { isBlocking: 'yes' })).rejects.toThrow();
        await expect(transformAs(UpdateTaskDependencyDto, { autoResolve: 'yes' })).rejects.toThrow();
      });
    });

    describe('P2B1-4 UpdateProjectDto (PUT /projects/:id)', () => {
      it.each(FIELD_CASES.project)('拒null: $field -> 400 含$code', async ({ field, code }) => {
        const err = await captureRejection(UpdateProjectDto, { [field]: null });
        expect(err).toBeInstanceOf(BadRequestException);
        expect(JSON.stringify(err.getResponse())).toContain(code);
      });
      it.each(FIELD_CASES.project)('缺省回归: 不传$field 仍放行', async ({ field }) => {
        const payload: Record<string, unknown> = { description: 'keep-optional' };
        delete payload[field];
        await expect(transformAs(UpdateProjectDto, payload)).resolves.toBeDefined();
      });
      it.each(FIELD_CASES.project)('类型守恒: $field=$legal 仍放行', async ({ field, legal }) => {
        await expect(transformAs(UpdateProjectDto, { [field]: legal })).resolves.toBeDefined();
      });
      it('反向对照: 类型校验未被误伤（name/status非字符串仍拒）', async () => {
        await expect(transformAs(UpdateProjectDto, { name: 123 })).rejects.toThrow();
        await expect(transformAs(UpdateProjectDto, { status: 123 })).rejects.toThrow();
      });
    });
  });

  // ─── 层3: 真库HTTP端到端（进程内 supertest + TEST库5433） ───
  let app: INestApplication;
  let ds: DataSource;
  let userToken: string;
  let userId: string;
  const runId = Date.now();
  /** 服务端未处理异常捕获（负向预期: 修复后必须零500） */
  const serverErrors: unknown[] = [];
  let origConsoleError: typeof console.error;

  beforeAll(async () => {
    Object.assign(process.env, TEST_ENV);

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

    // 服务端500捕获（passthrough spy）: 修复后负向场景必须零未处理异常
    origConsoleError = console.error;
    jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (args[0] === 'Unhandled exception:' && args.length > 1) serverErrors.push(args[1]);
      return (origConsoleError as (...a: unknown[]) => void)(...args);
    });

    // 主平面用户: 自建账号走真实注册/登录链（同progress探针惯例）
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

    const userRows: Array<{ id: string }> = await ds.query(`SELECT id FROM users WHERE email = $1`, [email]);
    expect(userRows).toHaveLength(1);
    userId = userRows[0].id;
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await app.close();
    // env卫生: 还原，避免同worker进程串跑其他suite时env泄漏
    for (const k of Object.keys(TEST_ENV)) delete process.env[k];
  });

  const authed = <T extends { set: (name: string, value: string) => unknown }>(req: T): T => {
    req.set('Authorization', `Bearer ${userToken}`);
    return req;
  };

  /** 统一负向断言: 400 + 对应*_REQUIRED，且零服务端未处理异常（500/PG23502路径封死） */
  const expectNullRejectedAs400 = (res: { status: number; body: Record<string, unknown> }, code: string): void => {
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain(code);
    expect(serverErrors).toHaveLength(0);
  };

  /** 行快照: 取指定列（含updated_at），供零污染断言 */
  const snapRow = async (table: string, col: string, id: string): Promise<Record<string, unknown>> => {
    const rows: Array<Record<string, unknown>> = await ds.query(
      `SELECT ${col} AS val, updated_at AS updated_at FROM ${table} WHERE id = $1`,
      [id],
    );
    expect(rows).toHaveLength(1);
    return rows[0];
  };

  // ── 各端点种子工厂（每个用例独立种子，保证零污染断言干净；留痕PROBE-前缀） ──
  const seedNotification = async (): Promise<string> => {
    const repo = app.get(getRepositoryToken(Notification));
    const saved = await repo.save(
      repo.create({
        recipientUserId: userId,
        type: NotificationType.TASK_CREATED,
        title: `${PROBE_TAG}-${runId}-notif`,
      }),
    );
    return (saved as Notification).id;
  };

  const createTask = async (suffix: string): Promise<string> => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title: `${PROBE_TAG}-${runId}-task-${suffix}` })
      .expect(201);
    return res.body.data.id as string;
  };

  const seedSubtask = async (): Promise<{ taskId: string; subtaskId: string }> => {
    const taskId = await createTask(`sub-${Math.random().toString(36).slice(2, 8)}`);
    const title = `${PROBE_TAG}-${runId}-subtask`;
    await request(app.getHttpServer())
      .post(`/api/v1/tasks/${taskId}/subtasks`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ title })
      .expect(201);
    const rows: Array<{ id: string }> = await ds.query(
      `SELECT id FROM subtasks WHERE task_id = $1 AND title = $2 ORDER BY created_at DESC LIMIT 1`,
      [taskId, title],
    );
    expect(rows).toHaveLength(1);
    return { taskId, subtaskId: rows[0].id };
  };

  const seedDependency = async (): Promise<{ taskId: string; depId: string }> => {
    const taskId = await createTask(`dep-a-${Math.random().toString(36).slice(2, 8)}`);
    const dependsOnTaskId = await createTask(`dep-b-${Math.random().toString(36).slice(2, 8)}`);
    // CreateTaskDependencyDto.taskId 为@IsUUID必填且URL参数在controller阶段才回填，
    // body须显式携带taskId以过验证管道（值与URL一致，controller随后覆盖）。
    const seedRes = await request(app.getHttpServer())
      .post(`/api/v1/tasks/${taskId}/dependencies`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ taskId, dependsOnTaskId });
    if (seedRes.status !== 201) {
      origConsoleError(`[P2B1-3][seed] POST dependencies => ${seedRes.status} body=${JSON.stringify(seedRes.body)}`);
    }
    expect(seedRes.status).toBe(201);
    const rows: Array<{ id: string }> = await ds.query(
      `SELECT id FROM task_dependencies WHERE task_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [taskId],
    );
    expect(rows).toHaveLength(1);
    return { taskId, depId: rows[0].id };
  };

  const seedProject = async (): Promise<string> => {
    const name = `${PROBE_TAG}-${runId}-proj-${Math.random().toString(36).slice(2, 8)}`;
    await request(app.getHttpServer())
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ name })
      .expect(201);
    const rows: Array<{ id: string }> = await ds.query(
      `SELECT id FROM projects WHERE name = $1 ORDER BY created_at DESC LIMIT 1`,
      [name],
    );
    expect(rows).toHaveLength(1);
    return rows[0].id;
  };

  // ═══ P2B1-1: PATCH /notifications/:id ═══
  describe('P2B1-1 PATCH /notifications/:id (UpdateNotificationDto.title)', () => {
    const cases = FIELD_CASES.notification;
    const send = (id: string, body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).patch(`/api/v1/notifications/${id}`)).send(body);

    it.each(cases)(
      '拒null: $field:null -> 400 $code 且行零污染',
      async ({ field, code, col }) => {
        const id = await seedNotification();
        const before = await snapRow('notifications', col, id);
        const res = await send(id, { [field]: null });
        origConsoleError(`[P2B1-1][null] PATCH notifications ${field}:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
        expectNullRejectedAs400(res, code);
        const after = await snapRow('notifications', col, id);
        expect(after.val).toEqual(before.val);
        expect(after.updated_at).toEqual(before.updated_at); // 400零写路径: 行未被改写
      },
    );

    it.each(cases)(
      '缺省回归: 不传$field -> 200 行为不变',
      async ({ field, col }) => {
        const id = await seedNotification();
        const before = await snapRow('notifications', col, id);
        const res = await send(id, {});
        expect(res.status).toBe(200);
        const after = await snapRow('notifications', col, id);
        expect(after.val).toEqual(before.val);
      },
    );

    it.each(cases)(
      '类型守恒: 合法值 $field=$legal -> 200 且落库',
      async ({ field, legal, col, pre }) => {
        const id = await seedNotification();
        if (pre !== undefined) {
          const preRes = await send(id, { [field]: pre });
          expect(preRes.status).toBe(200);
        }
        const res = await send(id, { [field]: legal });
        expect(res.status).toBe(200);
        const after = await snapRow('notifications', col, id);
        expect(after.val).toEqual(legal);
      },
    );
  });

  // ═══ P2B1-2: PATCH /tasks/:taskId/subtasks/:id ═══
  describe('P2B1-2 PATCH /tasks/:taskId/subtasks/:id (UpdateSubtaskDto title/sortOrder/completed)', () => {
    const cases = FIELD_CASES.subtask;
    const send = (taskId: string, id: string, body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).patch(`/api/v1/tasks/${taskId}/subtasks/${id}`)).send(body);

    it.each(cases)(
      '拒null: $field:null -> 400 $code 且行零污染',
      async ({ field, code, col }) => {
        const { taskId, subtaskId } = await seedSubtask();
        const before = await snapRow('subtasks', col, subtaskId);
        const res = await send(taskId, subtaskId, { [field]: null });
        origConsoleError(`[P2B1-2][null] PATCH subtasks ${field}:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
        expectNullRejectedAs400(res, code);
        const after = await snapRow('subtasks', col, subtaskId);
        expect(after.val).toEqual(before.val);
        expect(after.updated_at).toEqual(before.updated_at);
      },
    );

    it.each(cases)(
      '缺省回归: 不传$field -> 200 行为不变',
      async ({ field, col }) => {
        const { taskId, subtaskId } = await seedSubtask();
        const before = await snapRow('subtasks', col, subtaskId);
        const res = await send(taskId, subtaskId, {});
        expect(res.status).toBe(200);
        const after = await snapRow('subtasks', col, subtaskId);
        expect(after.val).toEqual(before.val);
      },
    );

    it.each(cases)(
      '类型守恒: 合法值 $field=$legal -> 200 且落库',
      async ({ field, legal, col, pre }) => {
        const { taskId, subtaskId } = await seedSubtask();
        if (pre !== undefined) {
          const preRes = await send(taskId, subtaskId, { [field]: pre });
          expect(preRes.status).toBe(200);
        }
        const res = await send(taskId, subtaskId, { [field]: legal });
        expect(res.status).toBe(200);
        const after = await snapRow('subtasks', col, subtaskId);
        expect(after.val).toEqual(legal);
      },
    );
  });

  // ═══ P2B1-3: PATCH /tasks/:taskId/dependencies/:id ═══
  describe('P2B1-3 PATCH /tasks/:taskId/dependencies/:id (UpdateTaskDependencyDto dependencyType/isBlocking/autoResolve)', () => {
    const cases = FIELD_CASES.dependency;
    const send = (taskId: string, id: string, body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).patch(`/api/v1/tasks/${taskId}/dependencies/${id}`)).send(body);

    it.each(cases)(
      '拒null: $field:null -> 400 $code 且行零污染',
      async ({ field, code, col }) => {
        const { taskId, depId } = await seedDependency();
        const before = await snapRow('task_dependencies', col, depId);
        const res = await send(taskId, depId, { [field]: null });
        origConsoleError(`[P2B1-3][null] PATCH dependencies ${field}:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
        expectNullRejectedAs400(res, code);
        const after = await snapRow('task_dependencies', col, depId);
        expect(after.val).toEqual(before.val);
        expect(after.updated_at).toEqual(before.updated_at);
      },
    );

    it.each(cases)(
      '缺省回归: 不传$field -> 200 行为不变',
      async ({ field, col }) => {
        const { taskId, depId } = await seedDependency();
        const before = await snapRow('task_dependencies', col, depId);
        const res = await send(taskId, depId, {});
        expect(res.status).toBe(200);
        const after = await snapRow('task_dependencies', col, depId);
        expect(after.val).toEqual(before.val);
      },
    );

    it.each(cases)(
      '类型守恒: 合法值 $field=$legal -> 200 且落库',
      async ({ field, legal, col, pre }) => {
        const { taskId, depId } = await seedDependency();
        if (pre !== undefined) {
          const preRes = await send(taskId, depId, { [field]: pre });
          expect(preRes.status).toBe(200);
        }
        const res = await send(taskId, depId, { [field]: legal });
        expect(res.status).toBe(200);
        const after = await snapRow('task_dependencies', col, depId);
        expect(after.val).toEqual(legal);
      },
    );
  });

  // ═══ P2B1-4: PUT /projects/:id ═══
  describe('P2B1-4 PUT /projects/:id (UpdateProjectDto name/status)', () => {
    const cases = FIELD_CASES.project;
    const send = (id: string, body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).put(`/api/v1/projects/${id}`)).send(body);

    it.each(cases)(
      '拒null: $field:null -> 400 $code 且行零污染',
      async ({ field, code, col }) => {
        const id = await seedProject();
        const before = await snapRow('projects', col, id);
        const res = await send(id, { [field]: null });
        origConsoleError(`[P2B1-4][null] PUT projects ${field}:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
        expectNullRejectedAs400(res, code);
        const after = await snapRow('projects', col, id);
        expect(after.val).toEqual(before.val);
        expect(after.updated_at).toEqual(before.updated_at);
      },
    );

    it.each(cases)(
      '缺省回归: 不传$field -> 200 行为不变',
      async ({ field, col }) => {
        const id = await seedProject();
        const before = await snapRow('projects', col, id);
        const res = await send(id, {});
        expect(res.status).toBe(200);
        const after = await snapRow('projects', col, id);
        expect(after.val).toEqual(before.val);
      },
    );

    it.each(cases)(
      '类型守恒: 合法值 $field=$legal -> 200 且落库',
      async ({ field, legal, col, pre }) => {
        const id = await seedProject();
        if (pre !== undefined) {
          const preRes = await send(id, { [field]: pre });
          expect(preRes.status).toBe(200);
        }
        const res = await send(id, { [field]: legal });
        expect(res.status).toBe(200);
        const after = await snapRow('projects', col, id);
        expect(after.val).toEqual(legal);
      },
    );
  });
});
