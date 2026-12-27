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

  // D4/B3 边界修复回归钉（architect裁定2026-12-28·v1.4预建池B3）：parseMentions 直测
  // ① 前置边界守卫：@ 前邻字符属用户名字符集时不触发（邮箱 a@b.c 不再误捕 b.c）
  it('should_return_no_mentions_when_at_is_preceded_by_username_charset_char', () => {
    expect(service.parseMentions('a@b.c')).toEqual([]);
  });

  it('should_capture_only_real_mention_when_email_and_mention_coexist', () => {
    expect(service.parseMentions('a@b.c @alice')).toEqual(['alice']);
  });

  // ② 尾随截尾：捕获 token 末尾 [._-]+ 截去（尾点/尾连字符/尾下划线不再吞入 token）
  it('should_trim_trailing_dot_when_mention_is_followed_by_sentence_punctuation', () => {
    expect(service.parseMentions('hi @alice.')).toEqual(['alice']);
  });

  it('should_trim_trailing_hyphen_when_token_ends_with_hyphen', () => {
    expect(service.parseMentions('@bob-')).toEqual(['bob']);
  });

  it('should_trim_trailing_underscore_when_token_ends_with_underscore', () => {
    expect(service.parseMentions('@bob_')).toEqual(['bob']);
  });

  // 不变式：干净提及原样解析
  it('should_keep_clean_mention_unchanged_when_no_boundary_noise', () => {
    expect(service.parseMentions('@alice')).toEqual(['alice']);
  });

  // 尾随截尾残渣（'.'）不阻塞下一 @ 触发：'@alice.@bob' 双提及全捕获
  it('should_capture_both_mentions_when_trailing_dot_separates_two_mentions', () => {
    expect(service.parseMentions('@alice.@bob')).toEqual(['alice', 'bob']);
  });

  // 空token不产生条目：token 全为尾随截尾字符时截尾后为空，跳过
  it('should_skip_empty_token_when_token_consists_only_of_trailing_punctuation', () => {
    expect(service.parseMentions('@-')).toEqual([]);
    expect(service.parseMentions('@.')).toEqual([]);
    expect(service.parseMentions('@_')).toEqual([]);
    expect(service.parseMentions('@')).toEqual([]);
  });
});
