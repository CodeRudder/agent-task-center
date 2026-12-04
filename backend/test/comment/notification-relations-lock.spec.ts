import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CommentService } from '../../src/modules/comment/comment.service';
import { Comment } from '../../src/modules/comment/entities/comment.entity';
import { CommentMention } from '../../src/modules/comment/entities/comment-mention.entity';
import { CommentHistory } from '../../src/modules/comment/entities/comment-history.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { Task } from '../../src/modules/task/entities/task.entity';
import { NotificationService } from '../../src/modules/notification/notification.service';

/**
 * P3继承缺陷回归锁（TD-001余波）:
 * Task.creator关系已被TD-001删除(task.entity仅存creatorId裸列)。
 * comment.service通知块relations若再引'task.creator' → EntityPropertyNotFoundError
 * → 被try/catch吞掉 → 评论创建成功但通知静默失败。
 * 锁: relations禁含'task.creator' + 通知链 recipientId(task.creatorId) 必须可达。
 */
describe('CommentService.create notification relations lock (P3)', () => {
  let svc: CommentService;
  let commentRepoFindOne: jest.Mock;
  let notifyAdded: jest.Mock;
  const task = { id: 't1', creatorId: 'creator-1', assigneeId: 'agent-2' };
  const fullComment = {
    id: 'c1',
    taskId: 't1',
    content: 'hi',
    task: { id: 't1', creatorId: 'creator-1' },
    parent: null,
  };
  const manager = {
    findOne: jest.fn((e) => (e === Task ? Promise.resolve(task) : Promise.resolve({ ...task, id: 'c1' }))),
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
    commentRepoFindOne = jest.fn().mockResolvedValue(fullComment);
    notifyAdded = jest.fn().mockResolvedValue(undefined);
    const module = await Test.createTestingModule({
      providers: [
        CommentService,
        { provide: getRepositoryToken(Comment), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => ({ ...x, id: 'c1' })), findOne: commentRepoFindOne } },
        { provide: getRepositoryToken(CommentMention), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => x) } },
        { provide: getRepositoryToken(CommentHistory), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => x) } },
        { provide: getRepositoryToken(User), useValue: { findOne: jest.fn().mockResolvedValue(null) } },
        { provide: DataSource, useValue: dataSource },
        { provide: NotificationService, useValue: { createCommentAddedNotification: notifyAdded, createCommentMentionNotification: jest.fn(), createCommentReplyNotification: jest.fn() } },
      ],
    }).compile();
    svc = module.get(CommentService);
  });

  it('should_not_request_deleted_task_creator_relation_when_fetching_full_comment', async () => {
    await svc.create({ id: 'agent-2' }, { taskId: 't1', content: 'hi' } as any);
    const opts = commentRepoFindOne.mock.calls[0][0];
    expect(Array.isArray(opts.relations)).toBe(true);
    expect(opts.relations).not.toContain('task.creator');
    expect(opts.relations).toEqual(['task', 'parent', 'parent.author']);
  });

  it('should_fire_comment_added_notification_with_recipient_via_task_creatorId', async () => {
    await svc.create({ id: 'agent-2' }, { taskId: 't1', content: 'hi' } as any);
    expect(notifyAdded).toHaveBeenCalledTimes(1);
    expect(notifyAdded.mock.calls[0][0].task.creatorId).toBe('creator-1');
  });

  it('should_not_notify_when_commenter_is_task_creator', async () => {
    await svc.create({ id: 'creator-1' }, { taskId: 't1', content: 'self' } as any);
    expect(notifyAdded).not.toHaveBeenCalled();
  });
});
