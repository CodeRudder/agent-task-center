import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { instanceToPlain, plainToInstance } from 'class-transformer';
import { TaskService } from '../../src/modules/task/services/task.service';
import { Task, TaskStatus } from '../../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../../src/modules/task/services/task-status-machine.service';
import { CommentService } from '../../src/modules/comment/comment.service';
import { Comment } from '../../src/modules/comment/entities/comment.entity';
import { CommentMention } from '../../src/modules/comment/entities/comment-mention.entity';
import { CommentHistory } from '../../src/modules/comment/entities/comment-history.entity';
import { NotificationService } from '../../src/modules/notification/notification.service';
import { User } from '../../src/modules/user/entities/user.entity';
import { Agent } from '../../src/modules/agents/entities/agent.entity';
import { toUserSummary } from '../../src/modules/user/dto/user-summary.dto';

/**
 * BUG-V108-03 泄露回归锁（v1.0.9 P0验收门, QA L组7断言同源口径）
 *
 * 契约: assignee/author 等关系面 User 出参 = 六字段精确键集
 *   { id, username, displayName, avatarUrl, role, isActive }
 * password 由实体级 @Exclude + 全局 ClassSerializerInterceptor 兜底剥离。
 * G6'盲区补课: 断言"键集=六字段 且 无password/phone/feishuOpenId/preferences/email"。
 */
const FULL_USER = {
  id: 'u-1',
  email: 'victim@example.com',
  username: 'victim',
  password: '$2b$10$SHOULD_NEVER_LEAVE',
  displayName: 'Victim User',
  avatarUrl: 'https://cdn/a.png',
  role: 'user',
  feishuOpenId: 'ou_SECRET',
  isActive: true,
  phone: '13800000000',
  department: 'sec',
  position: 'staff',
  bio: 'b',
  preferences: { theme: 'dark' },
  lastLoginAt: new Date('2026-01-01'),
  loginCount: 3,
} as unknown as User;

const SIX_KEYS = ['id', 'username', 'displayName', 'avatarUrl', 'role', 'isActive'];
const FORBIDDEN_KEYS = ['password', 'email', 'phone', 'feishuOpenId', 'preferences', 'department', 'position', 'bio', 'lastLoginAt', 'loginCount'];

const expectSixField = (v: Record<string, unknown> | null) => {
  expect(v).not.toBeNull();
  expect(Object.keys(v as object).sort()).toEqual([...SIX_KEYS].sort());
  for (const k of FORBIDDEN_KEYS) expect(v).not.toHaveProperty(k);
};

describe('BUG-V108-03 user projection leak locks', () => {
  it('should_exclude_password_when_user_entity_serialized', () => {
    const entity = plainToInstance(User, FULL_USER, { exposeDefaultValues: false });
    const plain = instanceToPlain(entity);
    expect(plain).not.toHaveProperty('password');
    expect(plain.id).toBe('u-1');
  });

  it('should_project_exactly_six_fields_when_toUserSummary', () => {
    expectSixField(toUserSummary(FULL_USER) as unknown as Record<string, unknown>);
    expect(toUserSummary(null)).toBeNull();
    expect(toUserSummary(undefined)).toBeNull();
    expect(toUserSummary({ ...FULL_USER, avatarUrl: undefined } as unknown as User)).toMatchObject({ avatarUrl: null });
  });

  describe('task.service projection', () => {
    let svc: TaskService;
    const agentRepo = { find: jest.fn().mockResolvedValue([{ id: 'a-1', name: 'Agent One', status: 'online' }]) };
    const fullTask = () => ({
      id: 't-1', title: 'T', status: TaskStatus.TODO, assignee: { ...FULL_USER },
      dependencies: [], statusHistories: [], updatedAt: new Date('2026-01-02T00:00:00Z'),
    });
    const qb = () => {
      const chain: Record<string, unknown> = {};
      const ret = () => chain;
      chain['leftJoinAndSelect'] = ret; chain['where'] = ret; chain['andWhere'] = ret;
      chain['orderBy'] = ret; chain['skip'] = ret; chain['take'] = ret;
      chain['getManyAndCount'] = jest.fn().mockResolvedValue([[fullTask()], 1]);
      chain['getMany'] = jest.fn().mockResolvedValue([fullTask()]);
      return chain;
    };
    const repo = {
      createQueryBuilder: jest.fn(() => qb()),
      findOne: jest.fn().mockImplementation(async () => fullTask()),
    };

    beforeEach(async () => {
      jest.clearAllMocks();
      const module = await Test.createTestingModule({
        providers: [
          TaskService,
          { provide: getRepositoryToken(Task), useValue: repo },
          { provide: getRepositoryToken(Agent), useValue: agentRepo },
          { provide: getRepositoryToken(TaskStatusHistory), useValue: {} },
          { provide: TaskStatusMachineService, useValue: { validateTransition: jest.fn(), requireReason: jest.fn().mockReturnValue(false) } },
          { provide: DataSource, useValue: { query: jest.fn().mockResolvedValue([{ ok: true }]), transaction: jest.fn() } },
        ],
      }).compile();
      svc = module.get(TaskService);
    });

    it('should_project_assignee_six_fields_when_findAll', async () => {
      const { items } = await svc.findAll({});
      expectSixField(items[0].assignee as unknown as Record<string, unknown>);
    });

    it('should_project_assignee_six_fields_when_findOneDetail', async () => {
      const detail = await svc.findOne('t-1');
      expectSixField((detail as unknown as Record<string, unknown>).assignee as unknown as Record<string, unknown>);
    });

    it('should_project_assignee_six_fields_when_findIncremental', async () => {
      const { data } = await svc.findIncremental({ since: '2026-01-01T00:00:00Z' });
      expectSixField(data[0].assignee as unknown as Record<string, unknown>);
    });

    it('should_return_pure_array_three_fields_when_getAssigneeOptions', async () => {
      // v1.0.9方案①契约锁: {id,name,status}[], 无分页信封, select白名单(不裸Agent实体)
      const opts = await svc.getAssigneeOptions();
      expect(agentRepo.find).toHaveBeenCalledWith(expect.objectContaining({ select: { id: true, name: true, status: true } }));
      expect(Array.isArray(opts)).toBe(true);
      expect(Object.keys(opts[0]).sort()).toEqual(['id', 'name', 'status'].sort());
    });
  });

  describe('comment.service projection', () => {
    let svc: CommentService;
    const fullComment = () => ({
      id: 'c-1', taskId: 't-1', author: { ...FULL_USER },
      mentions: [{ id: 'm-1', mentionedUser: { ...FULL_USER } }],
      replies: [{ id: 'r-1', author: { ...FULL_USER } }],
      histories: [{ id: 'h-1', editor: { ...FULL_USER } }],
    });
    const commentRepo = {
      findAndCount: jest.fn().mockResolvedValue([[fullComment()], 1]),
      findOne: jest.fn().mockResolvedValue(fullComment()),
    };

    beforeEach(async () => {
      jest.clearAllMocks();
      const module = await Test.createTestingModule({
        providers: [
          CommentService,
          { provide: getRepositoryToken(Comment), useValue: commentRepo },
          { provide: getRepositoryToken(CommentMention), useValue: {} },
          { provide: getRepositoryToken(CommentHistory), useValue: {} },
          { provide: getRepositoryToken(User), useValue: {} },
          { provide: DataSource, useValue: { manager: { findOne: jest.fn() }, transaction: jest.fn() } },
          { provide: NotificationService, useValue: { createCommentAddedNotification: jest.fn() } },
        ],
      }).compile();
      svc = module.get(CommentService);
    });

    it('should_project_author_and_mentions_six_fields_when_findByTaskId', async () => {
      const { comments } = await svc.findByTaskId('t-1');
      const c = comments[0];
      expectSixField(c.author as unknown as Record<string, unknown>);
      expectSixField(c.mentions[0].mentionedUser as unknown as Record<string, unknown>);
      expectSixField(c.replies[0].author as unknown as Record<string, unknown>);
    });

    it('should_project_author_histories_six_fields_when_findOne', async () => {
      const c = await svc.findOne('c-1');
      expectSixField(c.author as unknown as Record<string, unknown>);
      expectSixField(c.histories[0].editor as unknown as Record<string, unknown>);
    });
  });
});
