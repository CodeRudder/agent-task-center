import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CommentService } from '../../src/modules/comment/comment.service';
import { Comment } from '../../src/modules/comment/entities/comment.entity';
import { CommentMention } from '../../src/modules/comment/entities/comment-mention.entity';
import { CommentHistory } from '../../src/modules/comment/entities/comment-history.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { Task } from '../../src/modules/task/entities/task.entity';
import { NotificationService } from '../../src/modules/notification/notification.service';
import { AgentCommentsController } from '../../src/modules/agent-api/agent-comments.controller';
import { TaskService } from '../../src/modules/task/services/task.service';
import { ApiTokenGuard } from '../../src/modules/auth/guards/api-token.guard';
import { PermissionsGuard } from '../../src/modules/auth/guards/permissions.guard';
import { AgentRateLimitGuard } from '../../src/common/guards/agent-rate-limit.guard';

/**
 * BUG-08 回归 (P2, 2026-12-08): POST /agent/tasks/:taskId/comments 合法输入→500。
 *
 * 根因（backend-test容器异常栈实证）:
 *   QueryFailedError: comments FK FK_e6d38899c31997c45d128a8973b
 *   — Key (author_id)=(<agentId>) is not present in table "users".
 * V5 下 agent 是一等身份（tasks.assignee/creator、notifications.recipient 均接受 agentId），
 * 评论作者身份语义上就是 agent 自己的 id。修复 = 放宽 DB FK
 * （1796684409434-Bug08RelaxCommentsAuthorFk），代码侧不做任何伪造投影。
 *
 * 本spec锁两件事：
 * 1) authorId来源语义：service 落库的 authorId === agent 自己的 id（绝不投影成其他 user id）
 * 2) 落库实体形状：notifyUsers/mentions 不进 comments 行（避免未知列insert→500复发）
 */
describe('BUG-08 agent评论 authorId 身份语义 + 创建不500', () => {
  const AGENT_ID = 'e5e778c7-e5d4-4861-b33e-469f623bd4e4'; // qa-bgrp-A2, QA复验同款（不在users表）
  const TASK_ID = '2453899d-ea3c-4f6f-bf5d-4c3013e4d5bb';
  const task = { id: TASK_ID, creatorId: AGENT_ID, assigneeId: AGENT_ID, title: 'bgrp-host2' };

  let svc: CommentService;
  const manager = {
    findOne: jest.fn(),
    create: jest.fn((_e, payload) => ({ ...payload, id: 'c1' })),
    save: jest.fn(async (x) => (Array.isArray(x) ? x : { ...x, id: 'c1' })),
  };
  const dataSource = {
    transaction: jest.fn(async (cb) => cb(manager)),
    manager,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    manager.findOne.mockResolvedValue(task);
    const module = await Test.createTestingModule({
      providers: [
        CommentService,
        { provide: getRepositoryToken(Comment), useValue: { findOne: jest.fn() } },
        { provide: getRepositoryToken(CommentMention), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => x) } },
        { provide: getRepositoryToken(CommentHistory), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => x) } },
        // v1.2折叠线严格语义(v1.0.14 P1-recipient裁定b主修)适配：已知用户名解析到users.id域，查无返回null(由service抛400 UNKNOWN_MENTION)
        { provide: getRepositoryToken(User), useValue: { findOne: jest.fn((c: any) => c?.where?.username === 'u1' ? Promise.resolve({ id: 'user-u1' }) : Promise.resolve(null)) } },
        { provide: DataSource, useValue: dataSource },
        { provide: NotificationService, useValue: {
          createCommentAddedNotification: jest.fn(),
          createCommentMentionNotification: jest.fn(),
          createCommentReplyNotification: jest.fn(),
        } },
      ],
    }).compile();
    svc = module.get(CommentService);
  });

  it('should_resolve_when_agent_author_comments_own_task', async () => {
    // FK放宽前此处会因 authorId=agentId 不在users表而 QueryFailedError→500；
    // 修复后语义锁定：agent身份直落authorId，创建成功不抛异常。
    await expect(
      svc.create({ id: AGENT_ID }, { taskId: TASK_ID, content: 'agent路由复验合法' } as any),
    ).resolves.toMatchObject({ authorId: AGENT_ID, taskId: TASK_ID });
  });

  it('should_persist_authorId_as_agent_itself_not_projected_user', async () => {
    await svc.create({ id: AGENT_ID }, { taskId: TASK_ID, content: 'hi' } as any);
    expect(manager.create).toHaveBeenCalledWith(
      Comment,
      expect.objectContaining({ taskId: TASK_ID, authorId: AGENT_ID }),
    );
  });

  it('should_not_leak_notifyUsers_or_mentions_into_comment_row', async () => {
    // v1.2适配(PM裁决2026-12-18①): mentions:['u1']改走已知用户解析路径（严格语义下查无即400，原null-mock语义退役）
    await svc.create(
      { id: AGENT_ID },
      { taskId: TASK_ID, content: 'hi', notifyUsers: [AGENT_ID], mentions: ['u1'] } as any,
    );
    const row = manager.create.mock.calls.find(([e]) => e === Comment)[1];
    expect(row).not.toHaveProperty('notifyUsers');
    expect(row).not.toHaveProperty('mentions');
    expect(row).toMatchObject({ taskId: TASK_ID, authorId: AGENT_ID, content: 'hi' });
  });

  it('should_reject_unknown_mention_400_UNKNOWN_MENTION_strict_v1014', async () => {
    // v1.0.14严格裁定锁定：查无用户名→400 UNKNOWN_MENTION（拒绝未识别，不静默丢弃）
    await expect(
      svc.create(
        { id: AGENT_ID },
        { taskId: TASK_ID, content: 'hi', mentions: ['ghost'] } as any,
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.create(
        { id: AGENT_ID },
        { taskId: TASK_ID, content: 'hi', mentions: ['ghost'] } as any,
      ),
    ).rejects.toThrow('UNKNOWN_MENTION: ghost');
  });
});

describe('BUG-08 agent评论 controller 透传契约（subject + notifyUsers）', () => {
  const AGENT_ID = 'e5e778c7-e5d4-4861-b33e-469f623bd4e4';
  const TASK_ID = '2453899d-ea3c-4f6f-bf5d-4c3013e4d5bb';
  const taskService = { findOne: jest.fn() };
  const commentService = { create: jest.fn(), findByTaskId: jest.fn() };
  let controller: AgentCommentsController;

  beforeEach(async () => {
    jest.clearAllMocks();
    taskService.findOne.mockResolvedValue({ id: TASK_ID, assigneeId: AGENT_ID });
    commentService.create.mockResolvedValue({ id: 'c1', content: 'ok' });
    const moduleRef = await Test.createTestingModule({
      controllers: [AgentCommentsController],
      providers: [
        { provide: TaskService, useValue: taskService },
        { provide: CommentService, useValue: commentService },
      ],
    })
      .overrideGuard(ApiTokenGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AgentRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = moduleRef.get(AgentCommentsController);
  });

  it('should_pass_agent_subject_and_notifyUsers_through_to_service', async () => {
    const notifyUsers = ['11111111-2222-4333-8444-555555555555'];
    const res = await controller.addComment(
      TASK_ID,
      { content: '带通知对象的合法评论', notifyUsers } as any,
      { user: { id: AGENT_ID, name: 'qa-bgrp-A2', role: 'worker_agent' } } as any,
    );
    expect(commentService.create).toHaveBeenCalledWith(
      { id: AGENT_ID },
      expect.objectContaining({ taskId: TASK_ID, content: '带通知对象的合法评论', notifyUsers }),
    );
    expect(res).toMatchObject({ success: true, data: { id: 'c1' }, message: '评论添加成功' });
  });

  it('should_succeed_without_notifyUsers_contract_field', async () => {
    const res = await controller.addComment(
      TASK_ID,
      { content: '不带通知对象' } as any,
      { user: { id: AGENT_ID } } as any,
    );
    expect(commentService.create).toHaveBeenCalledWith(
      { id: AGENT_ID },
      expect.objectContaining({ taskId: TASK_ID, content: '不带通知对象' }),
    );
    expect(res.success).toBe(true);
  });
});
