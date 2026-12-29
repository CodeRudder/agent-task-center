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
import { CreateTemplateDto } from '../../src/modules/templates/dto/create-template.dto';
import { CreateAgentDto } from '../../src/modules/agents/dto/create-agent.dto';
import { CreateProjectDto } from '../../src/modules/project/dto/create-project.dto';
import { CreateCategoryDto } from '../../src/modules/category/dto/create-category.dto';
import { CreateTagDto } from '../../src/modules/tag/dto/create-tag.dto';
import { CreateSubtaskDto } from '../../src/modules/task/dto/subtask.dto';
import { CreateTaskDependencyDto } from '../../src/modules/task/dto/task-dependency.dto';
import { closeApp } from '../helpers/app-teardown';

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
    await closeApp(app);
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

  // ══════════════════════════════════════════════════════════════════
  // P2批3追加（PM令，Create面7端点11+1字段）: POST 显式null → 400+*_REQUIRED（零落库），
  // 缺省 → 201+DB默认值（可选语义保留），合法值 → 201+落库生效。
  // templates/agents/categories/tags 为admin面（P1收紧）: 批3在beforeAll把本套件
  // 自建用户提为admin（JwtStrategy每请求回读DB role，同token生效，同批2先例）。
  // Create面零污染语义: 400发生在管道阶段，目标表不得出现该请求诞生的行。
  // ══════════════════════════════════════════════════════════════════
  let b3AdminPromoted = false;
  const b3EnsureAdmin = async (): Promise<void> => {
    if (!b3AdminPromoted) {
      await ds.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [userId]);
      b3AdminPromoted = true;
    }
  };

  /** 批3零污染断言: 400后目标表按唯一名计数必须为0（该请求从未触达DB写入路径） */
  const b3ExpectNoRowByName = async (table: string, name: string, nameCol = 'name'): Promise<void> => {
    const rows: Array<{ c: number }> = await ds.query(
      `SELECT COUNT(*)::int AS c FROM ${table} WHERE ${nameCol} = $1`,
      [name],
    );
    expect(Number(rows[0].c)).toBe(0);
  };

  /** 按唯一名取行（取id与列值断言用） */
  const b3RowByName = async (table: string, name: string, nameCol = 'name'): Promise<Record<string, unknown>> => {
    const rows: Array<Record<string, unknown>> = await ds.query(
      `SELECT * FROM ${table} WHERE ${nameCol} = $1`,
      [name],
    );
    expect(rows).toHaveLength(1);
    return rows[0];
  };

  // ── P2B3-1: POST /templates（admin面, task_templates, 4字段含isActive卡内建议项） ──
  describe('P2B3-1 POST /templates (CreateTemplateDto category/defaultPriority/estimatedMinutes/isActive)', () => {
    const cases = [
      { field: 'category', code: 'CATEGORY_REQUIRED', legal: 'design' },
      { field: 'defaultPriority', code: 'DEFAULT_PRIORITY_REQUIRED', legal: 'high' },
      { field: 'estimatedMinutes', code: 'ESTIMATED_MINUTES_REQUIRED', legal: 60 },
      { field: 'isActive', code: 'IS_ACTIVE_REQUIRED', legal: false }, // 执行卡建议一并加固（服务层原有??true防护）——行为变更: null由201落true改为400
    ];
    const send = (body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).post('/api/v1/templates')).send(body);

    beforeAll(() => b3EnsureAdmin());

    it.each(cases)(
      '拒null: $field:null -> 400 $code 且零落库',
      async ({ field, code }) => {
        const name = `${PROBE_TAG}-b3-l3-tpl-null-${field}-${runId}`;
        const res = await send({ name, [field]: null });
        origConsoleError(`[P2B3-1][null] POST templates ${field}:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
        expectNullRejectedAs400(res, code);
        await b3ExpectNoRowByName('task_templates', name);
      },
    );

    it('缺省回归: 不传四字段 -> 201 原行为不变（category列实测nullable无默认值=NULL，其余DB默认medium/0/true）', async () => {
      const name = `${PROBE_TAG}-b3-l3-tpl-default-${runId}`;
      const res = await send({ name });
      expect(res.status).toBe(201);
      const row = await b3RowByName('task_templates', name);
      // 断言漂移直修后DB态（2026-12-27 06:45 DB直修：category列=NOT NULL DEFAULT 'general'，
      // 记录见docs/db/2026-12-27-testdb-schema-drift-fixes.md；PM令批准本探针spec最小更新对齐）
      expect(row.category).toBe('general');
      expect(row.default_priority).toBe('medium');
      expect(Number(row.estimated_minutes)).toBe(0);
      expect(row.is_active).toBe(true);
    });

    it.each(cases)(
      '类型守恒: 合法值 $field=$legal -> 201 且落库',
      async ({ field, legal }) => {
        const name = `${PROBE_TAG}-b3-l3-tpl-legal-${field}-${runId}`;
        const res = await send({ name, [field]: legal });
        expect(res.status).toBe(201);
        const row = await b3RowByName('task_templates', name);
        const colByField: Record<string, string> = {
          category: 'category',
          defaultPriority: 'default_priority',
          estimatedMinutes: 'estimated_minutes',
          isActive: 'is_active',
        };
        expect(String(row[colByField[field]])).toEqual(String(legal));
      },
    );
  });

  // ── P2B3-2: POST /agents（admin面, agents, maxConcurrentTasks） ──
  describe('P2B3-2 POST /agents (CreateAgentDto maxConcurrentTasks)', () => {
    const send = (body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).post('/api/v1/agents')).send(body);

    beforeAll(() => b3EnsureAdmin());

    it('拒null: maxConcurrentTasks:null -> 400 MAX_CONCURRENT_TASKS_REQUIRED 且零落库', async () => {
      const name = `${PROBE_TAG}-b3-l3-agent-null-${runId}`;
      const res = await send({ name, type: 'DEVELOPER', maxConcurrentTasks: null });
      origConsoleError(`[P2B3-2][null] POST agents maxConcurrentTasks:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
      expectNullRejectedAs400(res, 'MAX_CONCURRENT_TASKS_REQUIRED');
      await b3ExpectNoRowByName('agents', name);
    });

    it('缺省回归: 不传maxConcurrentTasks -> 201 且DB默认值5', async () => {
      const name = `${PROBE_TAG}-b3-l3-agent-default-${runId}`;
      const res = await send({ name, type: 'DEVELOPER' });
      expect(res.status).toBe(201);
      const row = await b3RowByName('agents', name);
      expect(Number(row.max_concurrent_tasks)).toBe(5);
    });

    it('类型守恒: maxConcurrentTasks=3 -> 201 且落库', async () => {
      const name = `${PROBE_TAG}-b3-l3-agent-legal-${runId}`;
      const res = await send({ name, type: 'QA', maxConcurrentTasks: 3 });
      expect(res.status).toBe(201);
      const row = await b3RowByName('agents', name);
      expect(Number(row.max_concurrent_tasks)).toBe(3);
    });
  });

  // ── P2B3-3: POST /projects（用户面, projects, status） ──
  describe('P2B3-3 POST /projects (CreateProjectDto status)', () => {
    const send = (body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).post('/api/v1/projects')).send(body);

    it('拒null: status:null -> 400 STATUS_REQUIRED 且零落库', async () => {
      const name = `${PROBE_TAG}-b3-l3-proj-null-${runId}`;
      const res = await send({ name, status: null });
      origConsoleError(`[P2B3-3][null] POST projects status:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
      expectNullRejectedAs400(res, 'STATUS_REQUIRED');
      await b3ExpectNoRowByName('projects', name);
    });

    it('缺省回归: 不传status -> 201 且DB默认值active', async () => {
      const name = `${PROBE_TAG}-b3-l3-proj-default-${runId}`;
      const res = await send({ name });
      expect(res.status).toBe(201);
      const row = await b3RowByName('projects', name);
      expect(row.status).toBe('active');
    });

    it('类型守恒: status=archived -> 201 且落库', async () => {
      const name = `${PROBE_TAG}-b3-l3-proj-legal-${runId}`;
      const res = await send({ name, status: 'archived' });
      expect(res.status).toBe(201);
      const row = await b3RowByName('projects', name);
      expect(row.status).toBe('archived');
    });
  });

  // ── P2B3-4: POST /categories（admin面, categories, color） ──
  describe('P2B3-4 POST /categories (CreateCategoryDto color)', () => {
    const send = (body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).post('/api/v1/categories')).send(body);

    beforeAll(() => b3EnsureAdmin());

    it('拒null: color:null -> 400 COLOR_REQUIRED 且零落库', async () => {
      const name = `${PROBE_TAG}-b3-l3-cat-null-${runId}`;
      const res = await send({ name, color: null });
      origConsoleError(`[P2B3-4][null] POST categories color:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
      expectNullRejectedAs400(res, 'COLOR_REQUIRED');
      await b3ExpectNoRowByName('categories', name);
    });

    it('缺省回归: 不传color -> 201 且DB默认值#10B981', async () => {
      const name = `${PROBE_TAG}-b3-l3-cat-default-${runId}`;
      const res = await send({ name });
      expect(res.status).toBe(201);
      const row = await b3RowByName('categories', name);
      expect(row.color).toBe('#10B981');
    });

    it('类型守恒: color="#10B981" -> 201 且落库', async () => {
      const name = `${PROBE_TAG}-b3-l3-cat-legal-${runId}`;
      const res = await send({ name, color: '#10B981' });
      expect(res.status).toBe(201);
      const row = await b3RowByName('categories', name);
      expect(row.color).toBe('#10B981');
    });
  });

  // ── P2B3-5: POST /tags（admin面, tags, color） ──
  describe('P2B3-5 POST /tags (CreateTagDto color)', () => {
    const send = (body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).post('/api/v1/tags')).send(body);

    beforeAll(() => b3EnsureAdmin());

    it('拒null: color:null -> 400 COLOR_REQUIRED 且零落库', async () => {
      const name = `${PROBE_TAG}-b3-l3-tag-null-${runId}`;
      const res = await send({ name, color: null });
      origConsoleError(`[P2B3-5][null] POST tags color:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
      expectNullRejectedAs400(res, 'COLOR_REQUIRED');
      await b3ExpectNoRowByName('tags', name);
    });

    it('缺省回归: 不传color -> 201 且DB默认值#3B82F6', async () => {
      const name = `${PROBE_TAG}-b3-l3-tag-default-${runId}`;
      const res = await send({ name });
      expect(res.status).toBe(201);
      const row = await b3RowByName('tags', name);
      expect(row.color).toBe('#3B82F6');
    });

    it('类型守恒: color="#EF4444" -> 201 且落库', async () => {
      const name = `${PROBE_TAG}-b3-l3-tag-legal-${runId}`;
      const res = await send({ name, color: '#EF4444' });
      expect(res.status).toBe(201);
      const row = await b3RowByName('tags', name);
      expect(row.color).toBe('#EF4444');
    });
  });

  // ── P2B3-6: POST /tasks/:taskId/subtasks（用户面, subtasks, sortOrder） ──
  describe('P2B3-6 POST /tasks/:taskId/subtasks (CreateSubtaskDto sortOrder)', () => {
    const send = (taskId: string, body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).post(`/api/v1/tasks/${taskId}/subtasks`)).send(body);

    it('拒null: sortOrder:null -> 400 SORT_ORDER_REQUIRED 且零落库', async () => {
      const taskId = await createTask(`b3sub-null-${runId}`);
      const res = await send(taskId, { title: `${PROBE_TAG}-b3-l3-sub-null-${runId}`, sortOrder: null });
      origConsoleError(`[P2B3-6][null] POST subtasks sortOrder:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
      expectNullRejectedAs400(res, 'SORT_ORDER_REQUIRED');
      const rows: Array<{ c: number }> = await ds.query(`SELECT COUNT(*)::int AS c FROM subtasks WHERE task_id = $1`, [taskId]);
      expect(Number(rows[0].c)).toBe(0);
    });

    it('缺省回归: 不传sortOrder -> 201 且DB默认值0', async () => {
      const taskId = await createTask(`b3sub-default-${runId}`);
      const title = `${PROBE_TAG}-b3-l3-sub-default-${runId}`;
      const res = await send(taskId, { title });
      expect(res.status).toBe(201);
      const row = await b3RowByName('subtasks', title, 'title');
      expect(Number(row.sort_order)).toBe(0);
    });

    it('类型守恒: sortOrder=0（falsy合法值） -> 201 且落库', async () => {
      const taskId = await createTask(`b3sub-legal-${runId}`);
      const title = `${PROBE_TAG}-b3-l3-sub-legal-${runId}`;
      const res = await send(taskId, { title, sortOrder: 0 });
      expect(res.status).toBe(201);
      const row = await b3RowByName('subtasks', title, 'title');
      expect(Number(row.sort_order)).toBe(0);
    });
  });

  // ── P2B3-7: POST /tasks/:taskId/dependencies（用户面, task_dependencies, 3字段） ──
  // 已知坑（批1报告）: CreateTaskDependencyDto.taskId 为@IsUUID必填且管道阶段URL参数未回填
  // —— POST body须显式携带合法taskId（与URL一致，controller随后覆盖）。
  describe('P2B3-7 POST /tasks/:taskId/dependencies (CreateTaskDependencyDto dependencyType/isBlocking/autoResolve)', () => {
    const send = (taskId: string, body: Record<string, unknown>) =>
      authed(request(app.getHttpServer()).post(`/api/v1/tasks/${taskId}/dependencies`)).send(body);

    const twoTasks = async (): Promise<{ taskId: string; dependsOnTaskId: string }> => ({
      taskId: await createTask(`b3dep-a-${Math.random().toString(36).slice(2, 8)}`),
      dependsOnTaskId: await createTask(`b3dep-b-${Math.random().toString(36).slice(2, 8)}`),
    });

    it.each([
      { field: 'dependencyType', code: 'DEPENDENCY_TYPE_REQUIRED', legal: 'related', col: 'dependency_type' },
      { field: 'isBlocking', code: 'IS_BLOCKING_REQUIRED', legal: false, col: 'is_blocking' },
      { field: 'autoResolve', code: 'AUTO_RESOLVE_REQUIRED', legal: false, col: 'auto_resolve' },
    ])(
      '拒null: $field:null -> 400 $code 且零落库',
      async ({ field, code }) => {
        const { taskId, dependsOnTaskId } = await twoTasks();
        const res = await send(taskId, { taskId, dependsOnTaskId, [field]: null });
        origConsoleError(`[P2B3-7][null] POST dependencies ${field}:null => HTTP ${res.status} body=${JSON.stringify(res.body)}`);
        expectNullRejectedAs400(res, code);
        const rows: Array<{ c: number }> = await ds.query(`SELECT COUNT(*)::int AS c FROM task_dependencies WHERE task_id = $1`, [taskId]);
        expect(Number(rows[0].c)).toBe(0);
      },
    );

    it('缺省回归: 不传三字段 -> 201 且DB默认值（blocking/true/false）', async () => {
      const { taskId, dependsOnTaskId } = await twoTasks();
      const res = await send(taskId, { taskId, dependsOnTaskId });
      expect(res.status).toBe(201);
      const rows: Array<Record<string, unknown>> = await ds.query(
        `SELECT * FROM task_dependencies WHERE task_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [taskId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].dependency_type).toBe('blocking');
      expect(rows[0].is_blocking).toBe(true);
      expect(rows[0].auto_resolve).toBe(false);
    });

    it.each([
      { field: 'dependencyType', legal: 'related', col: 'dependency_type' },
      { field: 'isBlocking', legal: false, col: 'is_blocking' },
      { field: 'autoResolve', legal: false, col: 'auto_resolve' },
    ])(
      '类型守恒: 合法值 $field=$legal（含falsy false） -> 201 且落库',
      async ({ field, legal, col }) => {
        const { taskId, dependsOnTaskId } = await twoTasks();
        const res = await send(taskId, { taskId, dependsOnTaskId, [field]: legal });
        expect(res.status).toBe(201);
        const rows: Array<Record<string, unknown>> = await ds.query(
          `SELECT * FROM task_dependencies WHERE task_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [taskId],
        );
        expect(rows).toHaveLength(1);
        expect(String(rows[0][col])).toEqual(String(legal));
      },
    );
  });
});

// ══════════════════════════════════════════════════════════════════════════
// P2批3追加: 层1 校验层 —— Create面7端点（11+1字段）null拒收/缺省放行/合法放行/错型仍拒
// （不依赖DB；prodPipe镜像src/main.ts；批1/批2既有用例未改动）
// ══════════════════════════════════════════════════════════════════════════
const UUID_A = '11111111-2222-4333-8444-555555555555';
const UUID_B = '11111111-2222-4333-8444-555555555556';

describe('P2批3 层1 校验层: Create面7DTO null拒收(*_REQUIRED)，缺省/合法放行，错型仍拒', () => {
  const transformAs = (metatype: unknown, payload: unknown) =>
    prodPipe.transform(payload, { type: 'body', metatype: metatype as never });

  const captureRejection = async (metatype: unknown, payload: unknown): Promise<BadRequestException> =>
    (await transformAs(metatype, payload).catch((e: unknown) => e)) as BadRequestException;

  describe('P2B3-1 CreateTemplateDto (POST /templates)', () => {
    const base = { name: 'b3-l1-tpl' };
    const cases = [
      { field: 'category', code: 'CATEGORY_REQUIRED', legal: 'design', wrong: 'no-such-category' },
      { field: 'defaultPriority', code: 'DEFAULT_PRIORITY_REQUIRED', legal: 'high', wrong: 'no-such-priority' },
      { field: 'estimatedMinutes', code: 'ESTIMATED_MINUTES_REQUIRED', legal: 60, wrong: -5 },
      { field: 'isActive', code: 'IS_ACTIVE_REQUIRED', legal: false, wrong: 'yes' },
    ];
    it.each(cases)('拒null: $field -> 400 含$code', async ({ field, code }) => {
      const err = await captureRejection(CreateTemplateDto, { ...base, [field]: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain(code);
    });
    it('缺省回归: 仅必填name（四字段缺省）仍放行', async () => {
      await expect(transformAs(CreateTemplateDto, { ...base })).resolves.toBeDefined();
    });
    it.each(cases)('类型守恒: $field=$legal 仍放行', async ({ field, legal }) => {
      await expect(transformAs(CreateTemplateDto, { ...base, [field]: legal })).resolves.toBeDefined();
    });
    it('反向对照: 错型/越界仍拒（枚举非法值/负数分钟/非布尔）', async () => {
      await expect(transformAs(CreateTemplateDto, { ...base, category: 'no-such-category' })).rejects.toThrow();
      await expect(transformAs(CreateTemplateDto, { ...base, defaultPriority: 'no-such-priority' })).rejects.toThrow();
      await expect(transformAs(CreateTemplateDto, { ...base, estimatedMinutes: -5 })).rejects.toThrow();
      await expect(transformAs(CreateTemplateDto, { ...base, isActive: 'yes' })).rejects.toThrow();
    });
  });

  describe('P2B3-2 CreateAgentDto (POST /agents)', () => {
    const base = { name: 'b3-l1-agent', type: 'DEVELOPER' };
    it('拒null: maxConcurrentTasks -> 400 含MAX_CONCURRENT_TASKS_REQUIRED', async () => {
      const err = await captureRejection(CreateAgentDto, { ...base, maxConcurrentTasks: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain('MAX_CONCURRENT_TASKS_REQUIRED');
    });
    it('缺省回归: name+type仍放行', async () => {
      await expect(transformAs(CreateAgentDto, { ...base })).resolves.toBeDefined();
    });
    it('类型守恒: maxConcurrentTasks=3 仍放行', async () => {
      await expect(transformAs(CreateAgentDto, { ...base, maxConcurrentTasks: 3 })).resolves.toBeDefined();
    });
    it('反向对照: 越界0/11与非数值仍拒（@Min/@Max未误伤）', async () => {
      await expect(transformAs(CreateAgentDto, { ...base, maxConcurrentTasks: 0 })).rejects.toThrow();
      await expect(transformAs(CreateAgentDto, { ...base, maxConcurrentTasks: 11 })).rejects.toThrow();
      await expect(transformAs(CreateAgentDto, { ...base, maxConcurrentTasks: 'many' })).rejects.toThrow();
    });
  });

  describe('P2B3-3 CreateProjectDto (POST /projects)', () => {
    const base = { name: 'b3-l1-proj' };
    it('拒null: status -> 400 含STATUS_REQUIRED', async () => {
      const err = await captureRejection(CreateProjectDto, { ...base, status: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain('STATUS_REQUIRED');
    });
    it('缺省回归: 仅name仍放行', async () => {
      await expect(transformAs(CreateProjectDto, { ...base })).resolves.toBeDefined();
    });
    it('类型守恒: status=archived 仍放行', async () => {
      await expect(transformAs(CreateProjectDto, { ...base, status: 'archived' })).resolves.toBeDefined();
    });
    it('反向对照: status非字符串仍拒', async () => {
      await expect(transformAs(CreateProjectDto, { ...base, status: 123 })).rejects.toThrow();
    });
  });

  describe('P2B3-4 CreateCategoryDto (POST /categories)', () => {
    const base = { name: 'b3-l1-cat' };
    it('拒null: color -> 400 含COLOR_REQUIRED', async () => {
      const err = await captureRejection(CreateCategoryDto, { ...base, color: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain('COLOR_REQUIRED');
    });
    it('缺省回归: 仅name仍放行', async () => {
      await expect(transformAs(CreateCategoryDto, { ...base })).resolves.toBeDefined();
    });
    it('类型守恒: color="#10B981" 仍放行', async () => {
      await expect(transformAs(CreateCategoryDto, { ...base, color: '#10B981' })).resolves.toBeDefined();
    });
    it('反向对照: 非HEX色值仍拒（@IsHexColor未误伤）', async () => {
      await expect(transformAs(CreateCategoryDto, { ...base, color: 'zzz' })).rejects.toThrow();
    });
  });

  describe('P2B3-5 CreateTagDto (POST /tags)', () => {
    const base = { name: 'b3-l1-tag' };
    it('拒null: color -> 400 含COLOR_REQUIRED', async () => {
      const err = await captureRejection(CreateTagDto, { ...base, color: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain('COLOR_REQUIRED');
    });
    it('缺省回归: 仅name仍放行', async () => {
      await expect(transformAs(CreateTagDto, { ...base })).resolves.toBeDefined();
    });
    it('类型守恒: color="#EF4444" 仍放行', async () => {
      await expect(transformAs(CreateTagDto, { ...base, color: '#EF4444' })).resolves.toBeDefined();
    });
    it('反向对照: 非HEX色值仍拒', async () => {
      await expect(transformAs(CreateTagDto, { ...base, color: 'not-hex' })).rejects.toThrow();
    });
  });

  describe('P2B3-6 CreateSubtaskDto (POST /tasks/:taskId/subtasks)', () => {
    const base = { title: 'b3-l1-sub' };
    it('拒null: sortOrder -> 400 含SORT_ORDER_REQUIRED', async () => {
      const err = await captureRejection(CreateSubtaskDto, { ...base, sortOrder: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain('SORT_ORDER_REQUIRED');
    });
    it('缺省回归: 仅title仍放行', async () => {
      await expect(transformAs(CreateSubtaskDto, { ...base })).resolves.toBeDefined();
    });
    it('类型守恒: sortOrder=0（falsy合法值）仍放行', async () => {
      await expect(transformAs(CreateSubtaskDto, { ...base, sortOrder: 0 })).resolves.toBeDefined();
    });
    it('反向对照: 非整数1.5仍拒（@IsInt未误伤）', async () => {
      await expect(transformAs(CreateSubtaskDto, { ...base, sortOrder: 1.5 })).rejects.toThrow();
    });
  });

  describe('P2B3-7 CreateTaskDependencyDto (POST /tasks/:taskId/dependencies)', () => {
    // 已知坑（批1报告）: taskId/dependsOnTaskId 为@IsUUID必填（管道阶段URL参数未回填），base必须携带合法UUID
    const base = { taskId: UUID_A, dependsOnTaskId: UUID_B };
    const cases = [
      { field: 'dependencyType', code: 'DEPENDENCY_TYPE_REQUIRED', legal: 'related', wrong: 'no-such-type' },
      { field: 'isBlocking', code: 'IS_BLOCKING_REQUIRED', legal: false, wrong: 'yes' },
      { field: 'autoResolve', code: 'AUTO_RESOLVE_REQUIRED', legal: false, wrong: 'yes' },
    ];
    it.each(cases)('拒null: $field -> 400 含$code', async ({ field, code }) => {
      const err = await captureRejection(CreateTaskDependencyDto, { ...base, [field]: null });
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify(err.getResponse())).toContain(code);
    });
    it('缺省回归: 仅taskId/dependsOnTaskId仍放行', async () => {
      await expect(transformAs(CreateTaskDependencyDto, { ...base })).resolves.toBeDefined();
    });
    it.each(cases)('类型守恒: $field=$legal（含falsy false）仍放行', async ({ field, legal }) => {
      await expect(transformAs(CreateTaskDependencyDto, { ...base, [field]: legal })).resolves.toBeDefined();
    });
    it('反向对照: 非法枚举/非布尔仍拒', async () => {
      await expect(transformAs(CreateTaskDependencyDto, { ...base, dependencyType: 'no-such-type' })).rejects.toThrow();
      await expect(transformAs(CreateTaskDependencyDto, { ...base, isBlocking: 'yes' })).rejects.toThrow();
      await expect(transformAs(CreateTaskDependencyDto, { ...base, autoResolve: 'yes' })).rejects.toThrow();
    });
    it('已知坑回归: 缺taskId（@IsUUID必填）管道阶段即拒 —— URL参数回填前行为不变', async () => {
      await expect(transformAs(CreateTaskDependencyDto, { dependsOnTaskId: UUID_B })).rejects.toThrow();
    });
  });
});
