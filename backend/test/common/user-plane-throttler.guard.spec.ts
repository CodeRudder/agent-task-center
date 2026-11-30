import { ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { UserPlaneThrottlerGuard } from '../../src/common/guards/user-plane-throttler.guard';

describe('UserPlaneThrottlerGuard (BUG-V5-03关联: 全局限流让出agent-api平面)', () => {
  beforeEach(() => jest.restoreAllMocks());
  const makeCtx = (url: string) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ originalUrl: url }) }),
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

  it('should_apply_global_throttle_to_admin_plane', async () => {
    const superSpy = jest
      .spyOn(ThrottlerGuard.prototype as any, 'canActivate')
      .mockResolvedValue(true);
    const guard = new UserPlaneThrottlerGuard({} as any, {} as any, {} as any) as any;
    await guard.canActivate(makeCtx('http://x/api/v1/agents'));
    expect(superSpy).toHaveBeenCalledTimes(1);
  });
});
