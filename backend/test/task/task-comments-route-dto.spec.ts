import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import request from 'supertest';
import { TaskController } from '../../src/modules/task/task.controller';
import { TaskService } from '../../src/modules/task/services/task.service';
import { CommentService } from '../../src/modules/comment/comment.service';

// BUG-01/BUG-07 regression: POST /api/v1/tasks/:id/comments previously bound
// `@Body() dto: any` — metatype `any` made the global ValidationPipe skip
// validation entirely:
//   - {} / {body:"x"} -> content=undefined -> commentService.create blew up 500 (BUG-01)
//   - {content:""} -> no @IsNotEmpty -> 201 empty comment persisted (BUG-07)
// Contract under test: the nested route MUST run the same global pipeline as
// main.ts (whitelist+forbidNonWhitelisted+transform, implicit conversion OFF).
const TASK_ID = '123e4567-e89b-42d3-a456-426614174000';

describe('TaskController POST /tasks/:id/comments DTO binding (BUG-01/BUG-07)', () => {
  let app: INestApplication;
  const commentService = { create: jest.fn() };
  const taskService = {};

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [TaskController],
      providers: [
        { provide: TaskService, useValue: taskService },
        { provide: CommentService, useValue: commentService },
      ],
    }).compile();

    app = moduleRef.createNestApplication(undefined, { logger: false });
    // replicate main.ts pipeline EXACTLY (prefix/versioning/pipes)
    app.setGlobalPrefix('api/v1');
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    // JWT guard replaced: inject an authenticated subject directly
    app.use((req: any, _res: any, next: () => void) => {
      req.user = { id: 'user-1', role: 'admin' };
      next();
    });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    commentService.create.mockImplementation(async (_subject, dto) => ({
      id: 'c1',
      ...dto,
    }));
  });

  const post = (body: any) =>
    request(app.getHttpServer())
      .post(`/api/v1/tasks/${TASK_ID}/comments`)
      .set('Authorization', 'Bearer test')
      .send(body);

  it('should_400_when_body_empty_object_and_not_reach_service_bug01', async () => {
    const res = await post({});
    expect(res.status).toBe(400);
    expect(commentService.create).not.toHaveBeenCalled();
  });

  it('should_400_when_unknown_field_body_x_forbidNonWhitelisted_bug01', async () => {
    const res = await post({ body: 'x' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('body');
    expect(commentService.create).not.toHaveBeenCalled();
  });

  it('should_400_when_content_empty_string_IsNotEmpty_bug07', async () => {
    const res = await post({ content: '' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('content');
    expect(commentService.create).not.toHaveBeenCalled();
  });

  it('should_201_when_content_valid_and_merge_taskId_from_path', async () => {
    const res = await post({ content: '正常评论' });
    expect(res.status).toBe(201);
    expect(commentService.create).toHaveBeenCalledWith(
      { id: 'user-1', role: 'admin' },
      { content: '正常评论', taskId: TASK_ID },
    );
  });

  it('should_201_when_valid_payload_with_parentId_mentions_notifyUsers', async () => {
    // BUG卡2026-12-27-0840：mentions契约对齐FE username域——fixture改username格式（notifyUsers仍UUID域不受影响）
    const parentId = '223e4567-e89b-42d3-a456-426614174000';
    const uid = '323e4567-e89b-42d3-a456-426614174000';
    const res = await post({
      content: '带引用与提及的评论',
      parentId,
      mentions: ['qa-mention-user'],
      notifyUsers: [uid],
    });
    expect(res.status).toBe(201);
    expect(commentService.create).toHaveBeenCalledWith(
      { id: 'user-1', role: 'admin' },
      { content: '带引用与提及的评论', parentId, mentions: ['qa-mention-user'], notifyUsers: [uid], taskId: TASK_ID },
    );
  });

  it('should_400_when_body_tries_to_smuggle_taskId_mass_assignment_guard', async () => {
    // taskId是路径参数注入：body里的taskId非白名单字段，必须400（防跨任务落评论）
    const res = await post({
      content: 'x',
      taskId: '923e4567-e89b-42d3-a456-426614174000',
    });
    expect(res.status).toBe(400);
    expect(commentService.create).not.toHaveBeenCalled();
  });

  it('should_400_when_content_over_2000_chars_MaxLength', async () => {
    const res = await post({ content: 'a'.repeat(2001) });
    expect(res.status).toBe(400);
    expect(commentService.create).not.toHaveBeenCalled();
  });

  // ── BUG卡2026-12-27-0840：mentions契约矛盾消除（DTO对齐service/FE username域）──
  // 原断言 should_400_when_mentions_not_uuid_array 基于DTO @IsUUID('4')，与service
  // 「mentions传username数组→userRepository解析→查无400 UNKNOWN_MENTION」的FE契约矛盾
  // （username被DTO拒 / UUID被service拒，两态皆不可用）。本组断言锁定新契约：
  // DTO放行username域；service严格语义由 comment.mentions-resolver.spec 单独锁定。
  it('should_201_when_mentions_username_array_passes_dto_fe_contract', async () => {
    const res = await post({ content: 'x', mentions: ['alice'] });
    expect(res.status).toBe(201);
    expect(commentService.create).toHaveBeenCalledWith(
      { id: 'user-1', role: 'admin' },
      { content: 'x', mentions: ['alice'], taskId: TASK_ID },
    );
  });

  it('should_201_when_mentions_not_a_uuid_no_longer_rejected_by_dto', async () => {
    // 契约修复实证：'not-a-uuid'是合法username形状，DTO不再拒；service层查无→400 UNKNOWN_MENTION（resolver spec锁定）
    const res = await post({ content: 'x', mentions: ['not-a-uuid'] });
    expect(res.status).toBe(201);
    expect(commentService.create).toHaveBeenCalledWith(
      { id: 'user-1', role: 'admin' },
      { content: 'x', mentions: ['not-a-uuid'], taskId: TASK_ID },
    );
  });

  it('should_201_when_mentions_empty_array_passes_dto', async () => {
    const res = await post({ content: 'x', mentions: [] });
    expect(res.status).toBe(201);
    expect(commentService.create).toHaveBeenCalledWith(
      { id: 'user-1', role: 'admin' },
      { content: 'x', mentions: [], taskId: TASK_ID },
    );
  });

  it('should_201_when_mentions_entry_exactly_100_chars_maxlength_boundary', async () => {
    // design v14-b1·§四.2边界：100字符=username上限，DTO放行
    const name = 'a'.repeat(100);
    const res = await post({ content: 'x', mentions: [name] });
    expect(res.status).toBe(201);
    expect(commentService.create).toHaveBeenCalledWith(
      { id: 'user-1', role: 'admin' },
      { content: 'x', mentions: [name], taskId: TASK_ID },
    );
  });

  it('should_400_when_mentions_entry_101_chars_exceeds_maxlength_100', async () => {
    // MaxLength(100)对版实证：users.username实列varchar(100)（design v14-b1·§二，255→100修正）
    const res = await post({ content: 'x', mentions: ['a'.repeat(101)] });
    expect(res.status).toBe(400);
    expect(commentService.create).not.toHaveBeenCalled();
  });

  it('should_400_when_notifyUsers_not_uuid_still_enforced', async () => {
    // notifyUsers不在本BUG卡范围：UUID校验保持不放松（休眠字段，后续卡片处理）
    const res = await post({ content: 'x', notifyUsers: ['not-a-uuid'] });
    expect(res.status).toBe(400);
    expect(commentService.create).not.toHaveBeenCalled();
  });
});
