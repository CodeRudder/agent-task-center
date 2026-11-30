import { RolesGuard } from '../../src/modules/auth/guards/roles.guard';
import { ROLES_KEY } from '../../src/common/decorators/roles.decorator';
import { ForbiddenException } from '@nestjs/common';

describe('RolesGuard (V5 P0 - 管理面角色校验)', () => {
  let guard: RolesGuard;
  const reflector = { getAllAndOverride: jest.fn() };

  const buildContext = (user: any) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
      getHandler: () => ({}),
      getClass: () => ({}),
    }) as any;

  beforeEach(() => {
    guard = new RolesGuard(reflector as any);
    jest.clearAllMocks();
  });

  it('should_allow_when_no_roles_metadata_present', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    expect(guard.canActivate(buildContext(undefined))).toBe(true);
  });

  it('should_allow_user_with_required_admin_role', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin']);
    expect(guard.canActivate(buildContext({ id: 'u1', role: 'admin' }))).toBe(true);
  });

  it('should_reject_plain_user_with_403_when_admin_required', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin']);
    expect(() => guard.canActivate(buildContext({ id: 'u2', role: 'user' }))).toThrow(
      ForbiddenException,
    );
  });

  it('should_reject_when_user_context_missing', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin']);
    expect(() => guard.canActivate(buildContext(undefined))).toThrow(ForbiddenException);
  });

  it('should_reject_when_role_field_missing', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin']);
    expect(() => guard.canActivate(buildContext({ id: 'u3' }))).toThrow(ForbiddenException);
  });

  it('should_allow_any_of_multiple_required_roles', () => {
    reflector.getAllAndOverride.mockReturnValue(['admin', 'admin_agent']);
    expect(guard.canActivate(buildContext({ role: 'admin_agent' }))).toBe(true);
    expect(() => guard.canActivate(buildContext({ role: 'worker_agent' }))).toThrow(
      ForbiddenException,
    );
  });
});

// 全局JwtAuthGuard对at_前缀返回403的语义由集成测试覆盖（agent token -> /agents = 403）
