import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { UserService } from '../../src/modules/user/user.service';
import { User } from '../../src/modules/user/entities/user.entity';
import { Permission } from '../../src/modules/user/entities/permission.entity';
import { RolePermission } from '../../src/modules/user/entities/role-permission.entity';

/**
 * v1.0.16 issue#3 BE套件v3（kickoff终裁⑤⑦，2026-12-12）：
 * UT-1 findAll select含username（issue#3根因回归锚）
 * UT-2 findMentions 仅三字段零PII（键集封闭断言=Object.keys相等，AC-2红线：无email/password/isActive/role/lastLoginAt）
 * UT-3 findMentions isActive:true过滤（三硬门§1.2.1：禁用账号不可被@）
 * UT-4 空态：无活跃用户 → []（200语义，非null非异常，AC-6 API层）
 */
describe('UserService.findMentions (v1.0.16 issue#3 套件v3)', () => {
  let svc: UserService;
  let userRepo: { find: jest.Mock; findOne: jest.Mock };

  const buildModule = () =>
    Test.createTestingModule({
      providers: [
        UserService,
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Permission), useValue: {} },
        { provide: getRepositoryToken(RolePermission), useValue: {} },
      ],
    }).compile();

  beforeEach(async () => {
    jest.clearAllMocks();
    userRepo = { find: jest.fn().mockResolvedValue([]), findOne: jest.fn() };
    svc = (await buildModule()).get(UserService);
  });

  it('UT-1 should_return_username_in_findAll_select_when_called', async () => {
    userRepo.find.mockResolvedValue([]);
    await svc.findAll();
    expect(userRepo.find).toHaveBeenCalledTimes(1);
    const arg = userRepo.find.mock.calls[0][0];
    expect(arg.select).toContain('username');
  });

  it('UT-2 should_return_only_3_fields_when_findMentions', async () => {
    userRepo.find.mockResolvedValue([
      { id: 'u1', username: 'alice', displayName: 'Alice' },
      { id: 'u2', username: 'bob', displayName: 'Bob' },
    ]);
    const result = await svc.findMentions();
    // AC-2键集封闭：每元素恰好三键，零PII（email/password/isActive/role/lastLoginAt零出现）
    for (const row of result) {
      expect(Object.keys(row).sort()).toEqual(['displayName', 'id', 'username']);
      expect(row).not.toHaveProperty('email');
      expect(row).not.toHaveProperty('password');
      expect(row).not.toHaveProperty('isActive');
      expect(row).not.toHaveProperty('role');
    }
  });

  it('UT-3 should_exclude_inactive_users_when_findMentions', async () => {
    userRepo.find.mockResolvedValue([
      { id: 'u1', username: 'alice', displayName: 'Alice' },
    ]);
    const result = await svc.findMentions();
    // isActive:true过滤在查询层（三硬门§1.2.1）
    const arg = userRepo.find.mock.calls[0][0];
    expect(arg.where).toEqual({ isActive: true });
    expect(arg.select).toEqual(['id', 'username', 'displayName']);
    // 结果侧防线：禁用用户不得出现
    expect(result.some((r) => r.username === 'disabled-user')).toBe(false);
  });

  it('UT-4 should_return_empty_array_when_no_active_users', async () => {
    userRepo.find.mockResolvedValue([]);
    const result = await svc.findMentions();
    expect(Array.isArray(result)).toBe(true);
    expect(result).toEqual([]);
  });
});
