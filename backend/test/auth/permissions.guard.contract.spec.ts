import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { PermissionsGuard } from '../../src/modules/auth/guards/permissions.guard';
import {
  RequirePermissions,
  PERMISSIONS_KEY,
} from '../../src/modules/auth/decorators/permissions.decorator';

/**
 * F4-BE死码删除候选三件回归前置钉（pool v1 F4节, architect裁定线）:
 * 在役=auth/guards/permissions.guard.ts（静态ROLE_PERMISSIONS映射版, 7注册点:
 * agent-api×4 controller + notification + attachments + auth.module providers/exports）。
 * 零引用死码（common/guards/permissions.guard + user/permission.guard +
 * common/decorators/permissions.decorator）删除后, 本钉=五注册点零回归判据。
 * 钉契约不钉实现: 静态映射内容不逐条钉, 只钉判定行为面。
 */
describe("PermissionsGuard contract (in-service, F4-BE regression pre-pin)", () => {
  let guard: PermissionsGuard;
  const reflector = { getAllAndOverride: jest.fn() };

  const buildContext = (user: any) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
      getHandler: () => ({}),
      getClass: () => ({}),
    }) as any;

  beforeEach(() => {
    guard = new PermissionsGuard(reflector as any);
    jest.clearAllMocks();
  });

  it("should_allow_when_no_permissions_metadata_present", () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    expect(guard.canActivate(buildContext({ role: "readonly_agent" }))).toBe(true);
  });

  it("should_throw_forbidden_when_user_context_missing", () => {
    reflector.getAllAndOverride.mockReturnValue(["task:read"]);
    expect(() => guard.canActivate(buildContext(undefined))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(buildContext(undefined))).toThrow("User role not found");
  });

  it("should_throw_forbidden_when_user_has_no_role", () => {
    reflector.getAllAndOverride.mockReturnValue(["task:read"]);
    expect(() => guard.canActivate(buildContext({ id: "u1" }))).toThrow("User role not found");
  });

  it("should_allow_admin_bypass_current_contract", () => {
    reflector.getAllAndOverride.mockReturnValue(["agent:delete"]);
    expect(guard.canActivate(buildContext({ role: "admin" }))).toBe(true);
  });

  it("should_allow_when_all_required_permissions_present_for_known_role", () => {
    reflector.getAllAndOverride.mockReturnValue(["task:create", "task:read"]);
    expect(guard.canActivate(buildContext({ role: "worker_agent" }))).toBe(true);
  });

  it("should_throw_forbidden_listing_missing_permissions_when_any_required_absent", () => {
    reflector.getAllAndOverride.mockReturnValue(["task:create", "task:delete"]);
    expect(() => guard.canActivate(buildContext({ role: "worker_agent" }))).toThrow(
      /Missing required permissions: .*(task:delete)/,
    );
  });

  it("should_treat_unknown_role_as_zero_permissions_and_reject_any_requirement", () => {
    reflector.getAllAndOverride.mockReturnValue(["task:read"]);
    expect(() => guard.canActivate(buildContext({ role: "ghost_role" }))).toThrow(
      ForbiddenException,
    );
  });
});

describe("RequirePermissions decorator contract (F4-BE)", () => {
  it("should_set_permissions_metadata_on_class", () => {
    @RequirePermissions("task:read", "comment:read")
    class Dummy {}

    const reflector = new (require("@nestjs/core").Reflector)();
    expect(reflector.get(PERMISSIONS_KEY, Dummy)).toEqual(["task:read", "comment:read"]);
  });

  it("should_share_the_same_metadata_key_between_decorator_and_guard", () => {
    const { PERMISSIONS_KEY: GUARD_KEY } =
      require("../../src/modules/auth/guards/permissions.guard") as {
        PERMISSIONS_KEY: string;
      };
    expect(GUARD_KEY).toBe(PERMISSIONS_KEY);
  });
});
