import { Test } from '@nestjs/testing';
import { ForbiddenException, ExecutionContext } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Reflector } from '@nestjs/core';
import { Permission } from '../../src/modules/user/entities/permission.entity';
import { RolePermission } from '../../src/modules/user/entities/role-permission.entity';
import { PermissionService } from '../../src/modules/user/permission.service';
import { PermissionGuard, PERMISSION_KEY } from '../../src/modules/user/permission.guard';

/**
 * W2-B1 覆盖率补齐: PermissionGuard(基线0%) + PermissionService(基线53%)
 * Guard: 无元数据放行/未登录403/admin直通/权限缺失403/角色未授权403/命中放行
 */
describe('PermissionGuard', () => {
  let guard: PermissionGuard;
  let reflector: { getAllAndOverride: jest.Mock };
  let permRepo: { findOne: jest.Mock };
  let rolePermRepo: { findOne: jest.Mock };

  const makeCtx = (user: any): ExecutionContext =>
    ({
      getHandler: () => 'handler-fn',
      getClass: () => 'controller-class',
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as unknown as ExecutionContext;

  beforeEach(async () => {
    reflector = { getAllAndOverride: jest.fn().mockReturnValue(null) };
    permRepo = { findOne: jest.fn().mockResolvedValue(null) };
    rolePermRepo = { findOne: jest.fn().mockResolvedValue(null) };
    const module = await Test.createTestingModule({
      providers: [
        PermissionGuard,
        { provide: Reflector, useValue: reflector },
        { provide: getRepositoryToken(Permission), useValue: permRepo },
        { provide: getRepositoryToken(RolePermission), useValue: rolePermRepo },
      ],
    }).compile();
    guard = module.get(PermissionGuard);
  });

  it('should_allow_access_when_no_permission_metadata_on_route', async () => {
    reflector.getAllAndOverride.mockReturnValue(null);
    const result = await guard.canActivate(makeCtx(undefined));
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(PERMISSION_KEY, ['handler-fn', 'controller-class']);
    expect(result).toBe(true);
    expect(permRepo.findOne).not.toHaveBeenCalled();
  });

  it('should_throw_403_when_request_has_no_user', async () => {
    reflector.getAllAndOverride.mockReturnValue({ resource: 'task', action: 'create' });
    const err = await guard.canActivate(makeCtx(undefined)).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toBe('用户未登录');
  });

  it('should_allow_admin_without_permission_lookup_when_user_is_admin', async () => {
    reflector.getAllAndOverride.mockReturnValue({ resource: 'task', action: 'create' });
    const result = await guard.canActivate(makeCtx({ id: 'u1', role: 'admin' }));
    expect(result).toBe(true);
    expect(permRepo.findOne).not.toHaveBeenCalled();
  });

  it('should_throw_403_when_permission_definition_not_exists', async () => {
    reflector.getAllAndOverride.mockReturnValue({ resource: 'nope', action: 'nope' });
    permRepo.findOne.mockResolvedValue(null);
    const err = await guard.canActivate(makeCtx({ id: 'u1', role: 'user' })).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toBe('权限不存在');
    expect(permRepo.findOne).toHaveBeenCalledWith({ where: { resourceType: 'nope', action: 'nope' } });
  });

  it('should_throw_403_when_user_role_lacks_required_permission', async () => {
    reflector.getAllAndOverride.mockReturnValue({ resource: 'task', action: 'delete' });
    permRepo.findOne.mockResolvedValue({ id: 'p1', resourceType: 'task', action: 'delete' });
    rolePermRepo.findOne.mockResolvedValue(null);
    const err = await guard.canActivate(makeCtx({ id: 'u1', role: 'user' })).catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toBe('权限不足');
    expect(rolePermRepo.findOne).toHaveBeenCalledWith({ where: { role: 'user', permissionId: 'p1' } });
  });

  it('should_allow_when_role_has_matching_role_permission_binding', async () => {
    reflector.getAllAndOverride.mockReturnValue({ resource: 'task', action: 'create' });
    permRepo.findOne.mockResolvedValue({ id: 'p1', resourceType: 'task', action: 'create' });
    rolePermRepo.findOne.mockResolvedValue({ role: 'user', permissionId: 'p1' });
    const result = await guard.canActivate(makeCtx({ id: 'u1', role: 'user' }));
    expect(result).toBe(true);
  });
});

describe('PermissionService', () => {
  let svc: PermissionService;
  let permRepo: { find: jest.Mock };
  let rolePermRepo: { find: jest.Mock };

  beforeEach(async () => {
    permRepo = { find: jest.fn().mockResolvedValue([]) };
    rolePermRepo = { find: jest.fn().mockResolvedValue([]) };
    const module = await Test.createTestingModule({
      providers: [
        PermissionService,
        { provide: getRepositoryToken(Permission), useValue: permRepo },
        { provide: getRepositoryToken(RolePermission), useValue: rolePermRepo },
      ],
    }).compile();
    svc = module.get(PermissionService);
  });

  it('should_return_all_permissions_mapped_from_repository', async () => {
    permRepo.find.mockResolvedValue([
      {
        id: 'p1',
        name: 'task:create',
        resourceType: 'task',
        action: 'create',
        description: 'd1',
      },
    ]);
    const result = await svc.getPermissions();
    expect(permRepo.find).toHaveBeenCalledWith({ order: { id: 'ASC' } });
    expect(result.permissions).toEqual([
      { id: 'p1', name: 'task:create', resourceType: 'task', action: 'create', description: 'd1' },
    ]);
  });

  it('should_return_static_three_role_catalog', async () => {
    const result = await svc.getRoles();
    expect(result.roles.map((r) => r.name)).toEqual(['admin', 'project_manager', 'user']);
  });

  it('should_return_permissions_of_role_when_role_has_bindings', async () => {
    rolePermRepo.find.mockResolvedValue([
      { role: 'admin', permission: { id: 'p1', name: 'x' } },
      { role: 'admin', permission: { id: 'p2', name: 'y' } },
    ] as any);
    const result = await svc.getPermissionsByRole('admin');
    expect(rolePermRepo.find).toHaveBeenCalledWith({ where: { role: 'admin' }, relations: ['permission'] });
    expect(result).toEqual([{ id: 'p1', name: 'x' }, { id: 'p2', name: 'y' }]);
  });

  it('should_return_empty_list_when_role_has_no_bindings', async () => {
    const result = await svc.getPermissionsByRole('ghost-role');
    expect(result).toEqual([]);
  });
});
