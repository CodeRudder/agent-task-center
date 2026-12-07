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
    const parentId = '223e4567-e89b-42d3-a456-426614174000';
    const uid = '323e4567-e89b-42d3-a456-426614174000';
    const res = await post({
      content: '带引用与提及的评论',
      parentId,
      mentions: [uid],
      notifyUsers: [uid],
    });
    expect(res.status).toBe(201);
    expect(commentService.create).toHaveBeenCalledWith(
      { id: 'user-1', role: 'admin' },
      { content: '带引用与提及的评论', parentId, mentions: [uid], notifyUsers: [uid], taskId: TASK_ID },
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

  it('should_400_when_mentions_not_uuid_array', async () => {
    const res = await post({ content: 'x', mentions: ['not-a-uuid'] });
    expect(res.status).toBe(400);
    expect(commentService.create).not.toHaveBeenCalled();
  });
});
