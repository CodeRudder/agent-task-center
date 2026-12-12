import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { NotFoundException } from '@nestjs/common';
import { CommentService } from '../../src/modules/comment/comment.service';
import { Comment } from '../../src/modules/comment/entities/comment.entity';
import { CommentMention } from '../../src/modules/comment/entities/comment-mention.entity';
import { CommentHistory } from '../../src/modules/comment/entities/comment-history.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { NotificationService } from '../../src/modules/notification/notification.service';

/**
 * v1.0.16 issue#3 套件v3 · API-11（kickoff终裁⑦，PM登记）：
 * comment创建带mentions → createCommentMentionNotification 逐被提用户送达断言
 * （收件人=mentionedUserId、承载taskId/authorId供type=COMMENT_MENTION落库、
 *   不通知自己、未知名静默跳过——repo无UNKNOWN_MENTION 400，草案v3已修正该语义）
 */
describe('CommentService.create → mention notification (套件v3 API-11)', () => {
  let svc: CommentService;
  let notificationSvc: {
    createCommentAddedNotification: jest.Mock;
    createCommentMentionNotification: jest.Mock;
    createCommentReplyNotification: jest.Mock;
  };
  let userRepo: { findOne: jest.Mock };
  let commentRepo: { findOne: jest.Mock };
  let taskFinder: jest.Mock;

  const task = { id: 't1', title: 'Task One', creatorId: 'creator-1', assigneeId: null };
  const fullComment = {
    id: 'c1',
    taskId: 't1',
    authorId: 'u1',
    parentId: null,
    content: 'hi',
    task,
  };

  const buildModule = async () => {
    taskFinder = jest.fn().mockResolvedValue(task);
    const moduleRef = await Test.createTestingModule({
      providers: [
        CommentService,
        { provide: getRepositoryToken(Comment), useValue: commentRepo },
        { provide: getRepositoryToken(CommentMention), useValue: {} },
        { provide: getRepositoryToken(CommentHistory), useValue: {} },
        { provide: getRepositoryToken(User), useValue: userRepo },
        {
          provide: DataSource,
          useValue: {
            manager: { findOne: taskFinder },
            transaction: jest.fn(async (cb: any) =>
              cb({
                create: jest.fn((_cls: any, data: any) => ({ id: 'c1', ...data })),
                save: jest.fn(async (e: any) => e),
              }),
            ),
          },
        },
        { provide: NotificationService, useValue: notificationSvc },
      ],
    }).compile();
    return moduleRef.get(CommentService);
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    userRepo = { findOne: jest.fn() };
    commentRepo = { findOne: jest.fn().mockResolvedValue(fullComment) };
    notificationSvc = {
      createCommentAddedNotification: jest.fn().mockResolvedValue({}),
      createCommentMentionNotification: jest.fn().mockResolvedValue({}),
      createCommentReplyNotification: jest.fn().mockResolvedValue({}),
    };
    svc = await buildModule();
  });

  it('API-11 should_notify_each_mentioned_user_with_recipient_and_task_anchor', async () => {
    // content@alice/@bob解析（username→id）与前端mentions传id双通道合并去重（Set）
    userRepo.findOne.mockImplementation(async ({ where }: any) =>
      where.username === 'alice' ? { id: 'u2' } : where.username === 'bob' ? { id: 'u3' } : null,
    );
    await svc.create({ id: 'u1', role: 'admin' } as any, {
      taskId: 't1',
      content: 'hi @alice and @bob',
      mentions: ['bob'],
    } as any);

    expect(notificationSvc.createCommentMentionNotification).toHaveBeenCalledTimes(2);
    const calls = notificationSvc.createCommentMentionNotification.mock.calls;
    expect(calls.map(([, rid]) => rid).sort()).toEqual(['u2', 'u3']);
    // fullComment承载taskId/authorId → 通知type=COMMENT_MENTION落库锚（relatedTaskId/relatedCommentId）
    expect(calls[0][0]).toMatchObject({ id: 'c1', taskId: 't1', authorId: 'u1' });
  });

  it('API-11b should_not_notify_self_when_author_mentions_self', async () => {
    userRepo.findOne.mockResolvedValue({ id: 'u1' });
    await svc.create({ id: 'u1', role: 'admin' } as any, {
      taskId: 't1',
      content: 'note to @u1',
    } as any);
    const recipients = notificationSvc.createCommentMentionNotification.mock.calls.map(([, rid]) => rid);
    expect(recipients).not.toContain('u1');
    expect(notificationSvc.createCommentMentionNotification).not.toHaveBeenCalled();
  });

  it('API-11c should_reject_unknown_username_with_400_unknown_mention', async () => {
    // v1.0.14 P1-recipient正典：拒绝未识别（非静默丢弃）——合流对齐（PM 2026-12-12）
    userRepo.findOne.mockResolvedValue(null);
    await expect(
      svc.create({ id: 'u1', role: 'admin' } as any, {
        taskId: 't1',
        content: 'hi @ghost',
      } as any),
    ).rejects.toThrow('UNKNOWN_MENTION: ghost');
    expect(notificationSvc.createCommentMentionNotification).not.toHaveBeenCalled();
  });

  it('should_throw_not_found_when_task_missing', async () => {
    taskFinder.mockResolvedValue(null);
    await expect(
      svc.create({ id: 'u1', role: 'admin' } as any, { taskId: 't-missing', content: 'x' } as any),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(notificationSvc.createCommentMentionNotification).not.toHaveBeenCalled();
  });
});
