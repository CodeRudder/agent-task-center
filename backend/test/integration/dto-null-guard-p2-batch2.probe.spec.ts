/**
 * BUG-2026-12-27-01同族·P2批2 修复回归spec（表驱动）: PartialType Update DTO 显式类化
 * ═══════════════════════════════════════════════════════════════════════════════
 * 背景（审计#5/#7/#11/#13，执行卡 team-docs/tasks/P2-null-guard-execution-card-dev2-2026-12-27.md 批2）:
 *   UpdateCategoryDto / UpdateTagDto / UpdateTemplateDto / UpdateAgentDto 曾为
 *   PartialType(CreateXDto) —— PartialType 给全部字段叠 @IsOptional()，显式 null
 *   跳过校验直通 service 层 Object.assign → entity NOT NULL 列 → PG 23502 → 500。
 *
 * 修复（照 BUG-V106-01 title 先例 / dev1 progress 修复 1b1abb9 同范式）:
 *   Update DTO 显式类化，NOT NULL 列字段 @ValidateIf(v!==undefined)+@IsDefined(XXX_REQUIRED)，
 *   undefined 缺省仍放行（可选语义保留），nullable 列保留 @IsOptional。
 *
 * 覆盖层级:
 *   层1 校验层: 镜像 src/main.ts 的 ValidationPipe（whitelist+forbidNonWhitelisted+
 *              transform+enableImplicitConversion:false）直证 null 被拒且含各自
 *              XXX_REQUIRED 码、缺省/合法值放行、越界/错型仍拒（防误伤）。
 *   层3 HTTP端到端(真库): AppModule + 真 ValidationPipe + TEST库(5433/agent_task_test)，
 *              四端点（PATCH /categories/:id、PATCH /tags/:id、PUT /templates/:id、
 *              PUT /agents/:id，均admin面）逐字段实证: 显式null→400+对应码+行零污染
 *              +零未处理异常；缺省{}→200行为不变；合法值→200+落库生效。
 *
 * 红线合规: 仅打 TEST 库（5433/agent_task_test，同 BUG-2026-12-27-01 探针先例），
 *           零触碰 PROD(3001/5432/5434)。产生的行带 `PROBE-BUG-2026-12-27-P2B2-<runId>`
 *           前缀留痕审计（遵循"禁再追加清理"红线，不删行）。
 */
import { Test } from '@nestjs/testing';
import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { UpdateCategoryDto } from '../../src/modules/category/dto/update-category.dto';
import { UpdateTagDto } from '../../src/modules/tag/dto/update-tag.dto';
import { UpdateTemplateDto } from '../../src/modules/templates/dto/update-template.dto';
import { UpdateAgentDto } from '../../src/modules/agents/dto/update-agent.dto';
import { closeApp } from '../helpers/app-teardown';

/** 层1: 校验管道必须逐项镜像 src/main.ts 全局 ValidationPipe */
const prodPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: false },
});

const PROBE_TAG = 'PROBE-BUG-2026-12-27-P2B2';
const TEST_DB: Record<string, string> = { DB_PORT: '5433', DB_DATABASE: 'agent_task_test' };

/** 表驱动: 批2四端点 NOT NULL 字段清单（字段/错误码/合法值/错型反例） */
const FIELD_MATRIX = [
  { dto: UpdateCategoryDto, label: 'UpdateCategoryDto(PATCH /categories/:id)', fields: [
    { field: 'name', code: 'NAME_REQUIRED', valid: 'P2B2-valid-name', wrongType: 123 },
    { field: 'color', code: 'COLOR_REQUIRED', valid: '#ABCDEF', wrongType: 'not-hex' },
  ] },
  { dto: UpdateTagDto, label: 'UpdateTagDto(PATCH /tags/:id)', fields: [
    { field: 'name', code: 'NAME_REQUIRED', valid: 'P2B2-valid-tag', wrongType: 456 },
    { field: 'color', code: 'COLOR_REQUIRED', valid: '#123456', wrongType: 'zzz' },
  ] },
  { dto: UpdateTemplateDto, label: 'UpdateTemplateDto(PUT /templates/:id)', fields: [
    { field: 'name', code: 'NAME_REQUIRED', valid: 'P2B2-valid-tpl', wrongType: 789 },
    { field: 'category', code: 'CATEGORY_REQUIRED', valid: 'design', wrongType: 'no-such-category' },
    { field: 'defaultPriority', code: 'DEFAULT_PRIORITY_REQUIRED', valid: 'high', wrongType: 'no-such-priority' },
    { field: 'estimatedMinutes', code: 'ESTIMATED_MINUTES_REQUIRED', valid: 30, wrongType: -5 },
    { field: 'isActive', code: 'IS_ACTIVE_REQUIRED', valid: false, wrongType: 'yes' },
  ] },
  { dto: UpdateAgentDto, label: 'UpdateAgentDto(PUT /agents/:id)', fields: [
    { field: 'name', code: 'NAME_REQUIRED', valid: 'P2B2-valid-agent', wrongType: 999 },
    { field: 'type', code: 'TYPE_REQUIRED', valid: 'QA', wrongType: 'no-such-type' },
    { field: 'maxConcurrentTasks', code: 'MAX_CONCURRENT_TASKS_REQUIRED', valid: 3, wrongType: 0 },
    { field: 'status', code: 'STATUS_REQUIRED', valid: 'ONLINE', wrongType: 'no-such-status' },
  ] },
] as const;

/** 表驱动: 层3四端点夹具（建行/路由/HTTP方法/字段列名映射） */
interface EndpointFixture {
  method: 'patch' | 'put';
  route: (id: string) => string;
  create: () => Promise<string>;
  /** 零污染断言读取的DB列（snake_case） */
  columns: Record<string, string>;
  table: string;
}

describe(`BUG-2026-12-27-01同族 P2批2: PartialType显式类化 null拒收400 ${PROBE_TAG}`, () => {
  // ─── 层1: 校验层实证（确定性，不依赖DB） ───
  describe('层1 校验层: 13字段 null逐一被拒（XXX_REQUIRED），缺省/合法值放行，错型仍拒', () => {
    const transformAs = (metatype: unknown, payload: unknown) =>
      prodPipe.transform(payload, { type: 'body', metatype: metatype as never });

    it('should_reject_null_with_xxx_required_on_every_not_null_field_when_explicit_null', async () => {
      for (const group of FIELD_MATRIX) {
        for (const f of group.fields) {
          const err = (await transformAs(group.dto, { [f.field]: null }).catch((e: unknown) => e)) as BadRequestException;
          expect(err).toBeInstanceOf(BadRequestException);
          expect(JSON.stringify(err.getResponse())).toContain(f.code);
          // eslint-disable-next-line no-console
          console.log(`[PROBE P2B2][L1] ${group.label} ${f.field}:null -> 400 ${f.code}`);
        }
      }
    });

    it('should_still_allow_absent_fields_optional_semantics_preserved_on_all_four_dtos', async () => {
      await expect(transformAs(UpdateCategoryDto, {})).resolves.toBeDefined();
      await expect(transformAs(UpdateTagDto, {})).resolves.toBeDefined();
      await expect(transformAs(UpdateTemplateDto, {})).resolves.toBeDefined();
      await expect(transformAs(UpdateAgentDto, {})).resolves.toBeDefined();
    });

    it('should_still_accept_valid_values_on_every_field', async () => {
      for (const group of FIELD_MATRIX) {
        for (const f of group.fields) {
          await expect(transformAs(group.dto, { [f.field]: f.valid })).resolves.toBeDefined();
        }
      }
    });

    it('should_still_reject_wrong_types_and_out_of_range_values_when_pipe_meets_existing_validators', async () => {
      // 反向对照: 同一管道下错型/越界仍须400 —— 证明 null 拒绝未误伤/未放松既有校验
      for (const group of FIELD_MATRIX) {
        for (const f of group.fields) {
          await expect(transformAs(group.dto, { [f.field]: f.wrongType })).rejects.toThrow();
        }
      }
    });
  });

  // ─── 层3: 真库端到端回归 ───
  let app: INestApplication;
  let ds: DataSource;
  let adminToken: string;
  const runId = Date.now();
  const serverErrors: unknown[] = [];
  let origConsoleError: typeof console.error;

  /** 四端点夹具（admin面）: 每端点先建一行再打PATCH/PUT */
  const fixtures: Record<'categories' | 'tags' | 'templates' | 'agents', EndpointFixture> = {
    categories: {
      method: 'patch',
      table: 'categories',
      columns: { name: 'name', color: 'color' },
      route: (id) => `/api/v1/categories/${id}`,
      create: async () => {
        const res = await request(app.getHttpServer())
          .post('/api/v1/categories')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ name: `${PROBE_TAG}-${runId}-cat`, color: '#10B981' })
          .expect(201);
        return res.body.data.id as string;
      },
    },
    tags: {
      method: 'patch',
      table: 'tags',
      columns: { name: 'name', color: 'color' },
      route: (id) => `/api/v1/tags/${id}`,
      create: async () => {
        const res = await request(app.getHttpServer())
          .post('/api/v1/tags')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ name: `${PROBE_TAG}-${runId}-tag`, color: '#3B82F6' })
          .expect(201);
        return res.body.data.id as string;
      },
    },
    templates: {
      method: 'put',
      table: 'task_templates',
      columns: { name: 'name', category: 'category', defaultPriority: 'default_priority', estimatedMinutes: 'estimated_minutes', isActive: 'is_active' },
      route: (id) => `/api/v1/templates/${id}`,
      create: async () => {
        const res = await request(app.getHttpServer())
          .post('/api/v1/templates')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ name: `${PROBE_TAG}-${runId}-tpl`, category: 'general' })
          .expect(201);
        return res.body.data.id as string;
      },
    },
    agents: {
      method: 'put',
      table: 'agents',
      columns: { name: 'name', type: 'type', maxConcurrentTasks: 'max_concurrent_tasks', status: 'status' },
      route: (id) => `/api/v1/agents/${id}`,
      create: async () => {
        const res = await request(app.getHttpServer())
          .post('/api/v1/agents')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ name: `${PROBE_TAG}-${runId}-agent`, type: 'DEVELOPER' })
          .expect(201);
        // TD-005 A1: 裸DTO全局envelope单层包装
        const d = res.body?.data as Record<string, unknown> | undefined;
        return ((d && typeof d === 'object' && 'data' in d ? d.data : d) as { id: string }).id;
      },
    },
  };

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

    // admin用户: 自建账号走真实注册链 → DB提权admin（JwtStrategy每请求回读DB role，同token即生效）
    const email = `${PROBE_TAG.toLowerCase()}-${runId}@probe.local`;
    await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password: 'Test123!@#', name: `${PROBE_TAG} admin` })
      .expect(201);
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: 'Test123!@#' })
      .expect(201);
    adminToken = login.body.data.accessToken;
    expect(adminToken).toBeDefined();
    await ds.query(`UPDATE users SET role = 'admin' WHERE email = $1`, [email]);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await closeApp(app);
    // env卫生: 还原TEST库指向，避免同worker进程串跑其他suite时env泄漏
    delete process.env.DB_PORT;
    delete process.env.DB_DATABASE;
  });

  /** 读行当前值（仅关注本批字段列） */
  const readRow = async (table: string, id: string): Promise<Record<string, unknown>> => {
    const rows = await ds.query(`SELECT * FROM ${table} WHERE id = $1`, [id]);
    expect(rows).toHaveLength(1);
    return rows[0] as Record<string, unknown>;
  };

  describe('层3 端到端: 每端点 null→400零污染 / 缺省→200不变 / 合法值→200落库', () => {
    for (const key of ['categories', 'tags', 'templates', 'agents'] as const) {
      const fx = fixtures[key];
      const group = FIELD_MATRIX.find((g) =>
        (key === 'categories' && g.dto === UpdateCategoryDto) ||
        (key === 'tags' && g.dto === UpdateTagDto) ||
        (key === 'templates' && g.dto === UpdateTemplateDto) ||
        (key === 'agents' && g.dto === UpdateAgentDto),
      )!;

      it(`should_reject_400_with_xxx_required_and_zero_row_mutation_when_${key}_patch_fields_explicit_null`, async () => {
        const id = await fx.create();
        const before = await readRow(fx.table, id);

        for (const f of group.fields) {
          const res = await request(app.getHttpServer())
            [fx.method](fx.route(id))
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ [f.field]: null });
          // eslint-disable-next-line no-console
          origConsoleError(`[PROBE P2B2][L3] ${key} ${f.field}:null => HTTP ${res.status}`);
          expect(res.status).toBe(400);
          expect(JSON.stringify(res.body)).toContain(f.code);
          // 负向请求零落库: 行不被污染
          const after = await readRow(fx.table, id);
          for (const camel of Object.keys(fx.columns)) {
            expect(after[fx.columns[camel]]).toEqual(before[fx.columns[camel]]);
          }
        }
        expect(serverErrors).toHaveLength(0); // 修复点: null不得再穿透到DB（原500路径封死）
      });

      it(`should_keep_200_untouched_row_when_${key}_patch_empty_body_absent_semantics_preserved`, async () => {
        const id = await fx.create();
        const before = await readRow(fx.table, id);
        const res = await request(app.getHttpServer())
          [fx.method](fx.route(id))
          .set('Authorization', `Bearer ${adminToken}`)
          .send({});
        expect([200, 201]).toContain(res.status);
        const after = await readRow(fx.table, id);
        for (const camel of Object.keys(fx.columns)) {
          expect(after[fx.columns[camel]]).toEqual(before[fx.columns[camel]]);
        }
        expect(serverErrors).toHaveLength(0);
      });

      it(`should_apply_valid_value_to_db_when_${key}_patch_single_not_null_field`, async () => {
        const id = await fx.create();
        const f = group.fields[0];
        const res = await request(app.getHttpServer())
          [fx.method](fx.route(id))
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ [f.field]: f.valid });
        expect([200, 201]).toContain(res.status);
        const after = await readRow(fx.table, id);
        expect(String(after[fx.columns[f.field]])).toEqual(String(f.valid));
        expect(serverErrors).toHaveLength(0);
      });
    }
  });
});
