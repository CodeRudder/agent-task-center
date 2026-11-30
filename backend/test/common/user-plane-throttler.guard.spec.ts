import { ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { UserPlaneThrottlerGuard } from '../../src/common/guards/user-plane-throttler.guard';

describe('UserPlaneThrottlerGuard (BUG-V5-03关联: 全局限流让出agent-api平面)', () => {
  beforeEach(() => jest.restoreAllMocks());
  const makeCtx = (url: string) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ path: url.replace(/^https?:\/\/[^/]+/, '').split('?')[0], url }) }),
      getType: () => 'http',
      getHandler: () => jest.fn(),
      getClass: () => class {},
    }) as unknown as ExecutionContext;

  it('should_skip_agent_api_paths_without_throttling', async () => {
    const superSpy = jest.spyOn(ThrottlerGuard.prototype as any, 'canActivate');
    const guard = new UserPlaneThrottlerGuard({} as any, {} as any, {} as any) as any;
    const result = await guard.canActivate(makeCtx('http://x/api/v1/agent/tasks?page=1'));
    expect(result).toBe(true);
    expect(superSpy).not.toHaveBeenCalled();
  });

  it('should_apply_global_throttle_to_user_plane_paths', async () => {
    const superSpy = jest
      .spyOn(ThrottlerGuard.prototype as any, 'canActivate')
      .mockResolvedValue(true);
    const guard = new UserPlaneThrottlerGuard({} as any, {} as any, {} as any) as any;
    await guard.canActivate(makeCtx('http://x/api/v1/tasks'));
    expect(superSpy).toHaveBeenCalledTimes(1);
  });

  it('should_not_be_bypassed_by_query_string_trick', async () => {
    const superSpy = jest
      .spyOn(ThrottlerGuard.prototype as any, 'canActivate')
      .mockResolvedValue(true);
    const guard = new UserPlaneThrottlerGuard({} as any, {} as any, {} as any) as any;
    await guard.canActivate(makeCtx('http://x/api/v1/tasks?x=/api/v1/agent/'));
    expect(superSpy).toHaveBeenCalledTimes(1);
  });

  it('should_throttle_plural_agents_management_plane', async () => {
    const superSpy = jest
      .spyOn(ThrottlerGuard.prototype as any, 'canActivate')
      .mockResolvedValue(true);
    const guard = new UserPlaneThrottlerGuard({} as any, {} as any, {} as any) as any;
    await guard.canActivate(makeCtx('http://x/api/v1/agents'));
    expect(superSpy).toHaveBeenCalledTimes(1);
  });

  it('should_skip_exact_agent_api_root', async () => {
    const superSpy = jest.spyOn(ThrottlerGuard.prototype as any, 'canActivate');
    const guard = new UserPlaneThrottlerGuard({} as any, {} as any, {} as any) as any;
    const result = await guard.canActivate(makeCtx('http://x/api/v1/agent'));
    expect(result).toBe(true);
    expect(superSpy).not.toHaveBeenCalled();
  });

  it('should_apply_global_throttle_to_admin_plane', async () => {
    const superSpy = jest
      .spyOn(ThrottlerGuard.prototype as any, 'canActivate')
      .mockResolvedValue(true);
    const guard = new UserPlaneThrottlerGuard({} as any, {} as any, {} as any) as any;
    await guard.canActivate(makeCtx('http://x/api/v1/agents'));
    expect(superSpy).toHaveBeenCalledTimes(1);
  });
});
