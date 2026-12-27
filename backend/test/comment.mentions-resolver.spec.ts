import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CommentService } from '../src/modules/comment/comment.service';
import { Comment } from '../src/modules/comment/entities/comment.entity';
import { CommentMention } from '../src/modules/comment/entities/comment-mention.entity';
import { CommentHistory } from '../src/modules/comment/entities/comment-history.entity';
import { User } from '../src/modules/user/entities/user.entity';
import { NotificationService } from '../src/modules/notification/notification.service';

jest.mock('../src/modules/task/services/task-access', () => ({
  ...jest.requireActual('../src/modules/task/services/task-access'),
  canAccessTask: jest.fn(() => true),
}));

/** v1.0.14 P1-recipient：mentions单一解析点（domain-normalization §2b，architect裁定b主修）
 *  契约：全部条目(FE-supplied+正文@解析)统一userRepository(username→users.id域=JWT sub域)；
 *  查无→400 UNKNOWN_MENTION:<entry>（agent-UUID伪装/不存在用户名两态同口径）。 */
describe('CommentService mentions resolver (v1.0.14 P1-recipient)', () => {
  let service: CommentService;
  const userRepo = { findOne: jest.fn() };
  const commentRepo = { create: jest.fn(), save: jest.fn(), findOne: jest.fn() };
  const mentionRepo = { create: jest.fn(), save: jest.fn() };
  const historyRepo = {};
  const notificationSvc = { createCommentMentionNotification: jest.fn() };
  const manager = {
    findOne: jest.fn(),
    create: jest.fn((_e, payload) => ({ ...payload, id: 'c1' })),
    save: jest.fn(async (x) => (Array.isArray(x) ? x : { ...x, id: 'c1' })),
  };
  const dataSource = {
    manager: {
      ...manager,
      // TD-003/T1任务存在性检查：manager.findOne(Task)必须命中
      findOne: jest.fn().mockResolvedValue({ id: 'task-1', creatorId: 'u-owner' }),
    },
    // BUG卡2026-12-27-0840：transaction真实执行回调（原直接返回），以断言mention行落users.id域
    transaction: jest.fn(async (cb: any) => cb(dataSource.manager)),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CommentService,
        { provide: getRepositoryToken(Comment), useValue: commentRepo },
        { provide: getRepositoryToken(CommentMention), useValue: mentionRepo },
        { provide: getRepositoryToken(CommentHistory), useValue: historyRepo },
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: DataSource, useValue: dataSource },
        { provide: NotificationService, useValue: notificationSvc },
      ],
    }).compile();
    service = module.get(CommentService);
  });

  beforeEach(() => jest.clearAllMocks());

  it('should_resolve_every_mention_via_userrepository_when_creating_comment', async () => {
    userRepo.findOne.mockResolvedValue({ id: 'u-100' });
    await service.create({ id: 'u-1' } as any, { taskId: 'task-1', content: 'hi', mentions: ['alice'] } as any);
    expect(userRepo.findOne).toHaveBeenCalledWith({ where: { username: 'alice' }, select: ['id'] });
    // BUG卡2026-12-27-0840：已存在username→201且mention行落users.id域（=JWT sub域），非username原值
    expect(manager.create).toHaveBeenCalledWith(
      CommentMention,
      expect.objectContaining({ commentId: 'c1', mentionedUserId: 'u-100' }),
    );
  });

  it('should_throw_400_unknown_mention_when_username_not_found', async () => {
    userRepo.findOne.mockResolvedValue(null);
    await expect(
      service.create({ id: 'u-1' } as any, { taskId: 'task-1', content: 'hi', mentions: ['nobody'] } as any),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('UNKNOWN_MENTION: nobody') });
  });

  it('should_throw_400_for_agent_uuid_masquerading_as_username', async () => {
    userRepo.findOne.mockResolvedValue(null);
    await expect(
      service.create({ id: 'u-1' } as any, {
        taskId: 'task-1', content: 'hi', mentions: ['045d4c73-1234-4abc-9def-000000000000'],
      } as any),
    ).rejects.toMatchObject({ status: 400, message: expect.stringContaining('UNKNOWN_MENTION: 045d4c73') });
  });

  it('should_skip_resolution_when_no_mentions_supplied', async () => {
    await expect(
      service.create({ id: 'u-1' } as any, { taskId: 'task-1', content: 'plain' } as any),
    ).resolves.toBeDefined();
    expect(userRepo.findOne).not.toHaveBeenCalled();
  });
});
