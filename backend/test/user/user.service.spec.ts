import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { User } from '../../src/modules/user/entities/user.entity';
import { Permission } from '../../src/modules/user/entities/permission.entity';
import { RolePermission } from '../../src/modules/user/entities/role-permission.entity';
import { UserService } from '../../src/modules/user/user.service';

/**
 * W2-B1 覆盖率补齐: UserService 纯单测（基线行覆盖21%）
 * Mock三Repository; 覆盖 CRUD/分页查询筛选分支/角色状态更新/权限详情聚合
 */
describe('UserService', () => {
  let svc: UserService;
  let userRepo: {
    findOne: jest.Mock;
    find: jest.Mock;
    createQueryBuilder: jest.Mock;
    save: jest.Mock;
  };
  let rolePermRepo: { find: jest.Mock };

  const mkUser = (over: Partial<User> = {}): User =>
    ({
      id: 'u1',
      email: 'a@b.c',
      username: 'alice',
      password: 'hashed',
      displayName: 'Alice',
      role: 'user',
      isActive: true,
      createdAt: new Date('2026-12-01T00:00:00Z'),
      lastLoginAt: new Date('2026-12-02T00:00:00Z'),
      ...over,
    }) as User;

  const mkQb = (users: User[], total: number) => {
    const qb = {
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([users, total]),
    };
    userRepo.createQueryBuilder.mockReturnValue(qb);
    return qb;
  };

  beforeEach(async () => {
    userRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn(),
      save: jest.fn(async (x) => x),
    };
    rolePermRepo = { find: jest.fn().mockResolvedValue([]) };
    const module = await Test.createTestingModule({
      providers: [
        UserService,
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Permission), useValue: {} },
        { provide: getRepositoryToken(RolePermission), useValue: rolePermRepo },
      ],
    }).compile();
    svc = module.get(UserService);
  });

  describe('findById', () => {
    it('should_return_user_when_found', async () => {
      userRepo.findOne.mockResolvedValue(mkUser());
      const result = await svc.findById('u1');
      expect(result.id).toBe('u1');
    });

    it('should_throw_404_when_user_missing', async () => {
      const err = await svc.findById('ghost').catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toBe('User not found');
    });
  });

  describe('findByEmail', () => {
    it('should_return_user_when_email_matched', async () => {
      userRepo.findOne.mockResolvedValue(mkUser());
      const result = await svc.findByEmail('a@b.c');
      expect(userRepo.findOne).toHaveBeenCalledWith({ where: { email: 'a@b.c' } });
      expect(result?.username).toBe('alice');
    });

    it('should_return_null_when_email_not_matched', async () => {
      const result = await svc.findByEmail('nobody@x.y');
      expect(result).toBeNull();
    });
  });

  describe('findAll', () => {
    it('should_select_only_safe_columns_when_listing', async () => {
      userRepo.find.mockResolvedValue([mkUser()]);
      const result = await svc.findAll();
      expect(userRepo.find).toHaveBeenCalledWith({
        // v13双线合一刷新：username入select为合并正典（v1.0.16 mentions选择器时代, findAll面向列表补username）
        select: ['id', 'username', 'email', 'displayName', 'role', 'createdAt'],
      });
      expect(result).toHaveLength(1);
    });
  });

  describe('updateProfile', () => {
    it('should_merge_and_save_when_user_exists', async () => {
      userRepo.findOne.mockResolvedValue(mkUser());
      const result = await svc.updateProfile('u1', { displayName: 'Alice2', bio: 'hi' });
      expect(result.displayName).toBe('Alice2');
      expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'Alice2', bio: 'hi' }));
    });

    it('should_throw_404_when_profile_target_missing', async () => {
      const err = await svc.updateProfile('ghost', { displayName: 'x' }).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(userRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('findAllWithPagination', () => {
    it('should_apply_default_paging_and_map_response_shape_when_no_filters', async () => {
      const qb = mkQb([mkUser()], 1);

      const result = await svc.findAllWithPagination({} as any);

      expect(qb.skip).toHaveBeenCalledWith(0); // page=1 → (1-1)*20
      expect(qb.take).toHaveBeenCalledWith(20);
      expect(qb.orderBy).toHaveBeenCalledWith('user.createdAt', 'DESC');
      expect(qb.andWhere).not.toHaveBeenCalled();
      expect(result.users[0]).toEqual({
        id: 'u1',
        username: 'alice',
        email: 'a@b.c',
        displayName: 'Alice',
        role: 'user',
        status: 'active',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        lastLoginAt: new Date('2026-12-02T00:00:00Z'),
      });
      expect(result.total).toBe(1);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(20);
    });

    it('should_filter_by_role_when_role_passed', async () => {
      const qb = mkQb([], 0);
      await svc.findAllWithPagination({ role: 'admin' } as any);
      expect(qb.andWhere).toHaveBeenCalledWith('user.role = :role', { role: 'admin' });
    });

    it('should_filter_isActive_true_when_status_active', async () => {
      const qb = mkQb([], 0);
      await svc.findAllWithPagination({ status: 'active' } as any);
      expect(qb.andWhere).toHaveBeenCalledWith('user.isActive = :isActive', { isActive: true });
    });

    it('should_filter_isActive_false_when_status_disabled', async () => {
      const qb = mkQb([], 0);
      await svc.findAllWithPagination({ status: 'disabled' } as any);
      expect(qb.andWhere).toHaveBeenCalledWith('user.isActive = :isActive', { isActive: false });
    });

    it('should_skip_status_filter_when_status_is_unknown_value', async () => {
      const qb = mkQb([], 0);
      await svc.findAllWithPagination({ status: 'bogus' } as any);
      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it('should_ilike_username_and_email_when_search_passed', async () => {
      const qb = mkQb([], 0);
      await svc.findAllWithPagination({ search: 'ali' } as any);
      expect(qb.andWhere).toHaveBeenCalledWith(
        '(user.username ILIKE :search OR user.email ILIKE :search)',
        { search: '%ali%' },
      );
    });

    it('should_map_disabled_status_and_custom_paging_when_user_inactive_on_page2', async () => {
      const qb = mkQb([mkUser({ isActive: false, id: 'u2' })], 1);
      const result = await svc.findAllWithPagination({ page: 2, pageSize: 10 } as any);
      expect(qb.skip).toHaveBeenCalledWith(10); // (2-1)*10
      expect(result.users[0].status).toBe('disabled');
      expect(result.page).toBe(2);
      expect(result.pageSize).toBe(10);
    });
  });

  describe('updateUserRole', () => {
    it('should_set_role_and_save_when_user_exists', async () => {
      userRepo.findOne.mockResolvedValue(mkUser());
      const result = await svc.updateUserRole('u1', 'admin' as any);
      expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({ role: 'admin' }));
      expect(result).toEqual({ success: true, message: 'Role updated successfully' });
    });

    it('should_throw_404_when_role_target_missing', async () => {
      const err = await svc.updateUserRole('ghost', 'admin' as any).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
    });
  });

  describe('updateUserStatus', () => {
    it('should_set_isActive_true_when_status_active', async () => {
      userRepo.findOne.mockResolvedValue(mkUser({ isActive: false }));
      const result = await svc.updateUserStatus('u1', 'active' as any);
      expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({ isActive: true }));
      expect(result.success).toBe(true);
    });

    it('should_set_isActive_false_when_status_disabled', async () => {
      userRepo.findOne.mockResolvedValue(mkUser({ isActive: true }));
      await svc.updateUserStatus('u1', 'disabled' as any);
      expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({ isActive: false }));
    });

    it('should_throw_404_when_status_target_missing', async () => {
      const err = await svc.updateUserStatus('ghost', 'active' as any).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
    });
  });

  describe('getUserWithPermissions', () => {
    it('should_aggregate_role_permissions_into_detail_response', async () => {
      userRepo.findOne.mockResolvedValue(mkUser({ role: 'project_manager' }));
      rolePermRepo.find.mockResolvedValue([
        {
          role: 'project_manager',
          permission: {
            id: 'p1',
            name: 'task:create',
            resourceType: 'task',
            action: 'create',
            description: '创建任务',
          },
        } as any,
      ]);

      const result = await svc.getUserWithPermissions('u1');

      expect(rolePermRepo.find).toHaveBeenCalledWith({
        where: { role: 'project_manager' },
        relations: ['permission'],
      });
      expect(result.permissions).toEqual([
        { id: 'p1', name: 'task:create', resource: 'task', action: 'create', description: '创建任务' },
      ]);
      expect(result.role).toBe('project_manager');
      expect(result.status).toBe('active');
    });

    it('should_return_empty_permissions_when_role_has_no_permissions', async () => {
      userRepo.findOne.mockResolvedValue(mkUser());
      rolePermRepo.find.mockResolvedValue([]);
      const result = await svc.getUserWithPermissions('u1');
      expect(result.permissions).toEqual([]);
    });
  });
});
