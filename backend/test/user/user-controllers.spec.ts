import { Test } from '@nestjs/testing';
import { PermissionController, RoleController } from '../../src/modules/user/permission.controller';
import { PermissionService } from '../../src/modules/user/permission.service';
import { UserController } from '../../src/modules/user/user.controller';
import { UserService } from '../../src/modules/user/user.service';
import { User } from '../../src/modules/user/entities/user.entity';

/**
 * W2-B1 覆盖率补齐: user域控制器handler薄层（基线 permission.controller 78% / user.controller 82%）
 * 控制器纯转发, 仅验证委托行为
 */
describe('PermissionController / RoleController', () => {
  let permCtl: PermissionController;
  let roleCtl: RoleController;
  let permissionService: { getPermissions: jest.Mock; getRoles: jest.Mock };

  beforeEach(async () => {
    permissionService = {
      getPermissions: jest.fn().mockResolvedValue({ permissions: [{ id: 'p1' }] }),
      getRoles: jest.fn().mockResolvedValue({ roles: [{ name: 'admin' }] }),
    };
    const module = await Test.createTestingModule({
      providers: [
        PermissionController,
        RoleController,
        { provide: PermissionService, useValue: permissionService },
      ],
    }).compile();
    permCtl = module.get(PermissionController);
    roleCtl = module.get(RoleController);
  });

  it('should_delegate_to_permission_service_when_getPermissions_called', async () => {
    const result = await permCtl.getPermissions();
    expect(permissionService.getPermissions).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ permissions: [{ id: 'p1' }] });
  });

  it('should_delegate_to_permission_service_when_getRoles_called', async () => {
    const result = await roleCtl.getRoles();
    expect(permissionService.getRoles).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ roles: [{ name: 'admin' }] });
  });
});

describe('UserController', () => {
  let ctl: UserController;
  let userService: { findById: jest.Mock; findAll: jest.Mock };

  beforeEach(async () => {
    userService = {
      findById: jest.fn().mockResolvedValue({ id: 'u1' } as User),
      findAll: jest.fn().mockResolvedValue([{ id: 'u1' } as User]),
    };
    const module = await Test.createTestingModule({
      providers: [UserController, { provide: UserService, useValue: userService }],
    }).compile();
    ctl = module.get(UserController);
  });

  it('should_delegate_with_request_user_id_when_getCurrentUser_called', async () => {
    const result = await ctl.getCurrentUser({ user: { id: 'u1' } });
    expect(userService.findById).toHaveBeenCalledWith('u1');
    expect(result).toEqual({ id: 'u1' });
  });

  it('should_delegate_to_findAll_when_list_endpoint_called', async () => {
    const result = await ctl.findAll();
    expect(userService.findAll).toHaveBeenCalledTimes(1);
    expect(result).toEqual([{ id: 'u1' }]);
  });
});
