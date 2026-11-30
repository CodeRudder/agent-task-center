import { Test } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CommentService } from '../../src/modules/comment/comment.service';
import { Comment } from '../../src/modules/comment/entities/comment.entity';
import { CommentMention } from '../../src/modules/comment/entities/comment-mention.entity';
import { CommentHistory } from '../../src/modules/comment/entities/comment-history.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { Task } from '../../src/modules/task/entities/task.entity';
import { NotificationService } from '../../src/modules/notification/notification.service';

// TD-003/T1: 评论写面同谓 — 非参与者不得在任何任务下落评论(G3写侧)
describe('CommentService.create task-access gate (T1)', () => {
  let svc: CommentService;
  const task = { id: 't1', creatorId: 'creator-1', assigneeId: 'agent-2' };
  const manager = {
    findOne: jest.fn(),
    create: jest.fn((c) => c),
    save: jest.fn(async (x) => (Array.isArray(x) ? x : { ...x, id: 'c1' })),
  };
  const dataSource = {
    query: jest.fn().mockResolvedValue([{ ok: true }]),
    transaction: jest.fn(async (cb) => cb(manager)),
    manager,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        CommentService,
        { provide: getRepositoryToken(Comment), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => ({ ...x, id: 'c1' })), findOne: jest.fn() } },
        { provide: getRepositoryToken(CommentMention), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => x) } },
        { provide: getRepositoryToken(CommentHistory), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => x) } },
        { provide: getRepositoryToken(User), useValue: { findOne: jest.fn().mockResolvedValue(null) } },
        { provide: DataSource, useValue: dataSource },
        { provide: NotificationService, useValue: { createCommentAddedNotification: jest.fn(), createCommentMentionNotification: jest.fn(), createCommentReplyNotification: jest.fn() } },
      ],
    }).compile();
    svc = module.get(CommentService);
  });

  it('should_403_when_subject_not_task_participant', async () => {
    manager.findOne.mockImplementation((e, o) =>
      Promise.resolve(e === Task ? task : { ...task, id: 'c1' }),
    );
    await expect(
      svc.create({ id: 'stranger-3' }, { taskId: 't1', content: 'hi' } as any),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should_404_when_task_missing', async () => {
    manager.findOne.mockImplementation((e, o) =>
      e === Task ? Promise.resolve(null) : Promise.resolve({ id: 'c1' }),
    );
    await expect(
      svc.create({ id: 'creator-1' }, { taskId: 'nope', content: 'hi' } as any),
    ).rejects.toThrow(NotFoundException);
  });

  it('should_pass_when_creator_and_assignee', async () => {
    manager.findOne.mockImplementation((e, o) =>
      Promise.resolve(e === Task ? task : { ...task, id: 'c1' }),
    );
    await expect(
      svc.create({ id: 'creator-1' }, { taskId: 't1', content: 'hi' } as any),
    ).resolves.toBeTruthy();
    await expect(
      svc.create({ id: 'agent-2' }, { taskId: 't1', content: 'hi' } as any),
    ).resolves.toBeTruthy();
  });
});
