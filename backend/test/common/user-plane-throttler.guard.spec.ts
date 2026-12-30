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

describe('UserPlaneThrottlerGuard.getTracker (v1.0.20 AC-429-1/2: per-user预算键)', () => {
  const guard = new UserPlaneThrottlerGuard({} as any, {} as any, {} as any) as any;

  it('should_return_user_id_tracker_for_authenticated_requests', async () => {
    const tracker = await guard.getTracker({ user: { id: 'agent-uuid-1' }, ip: '10.0.0.1' });
    expect(tracker).toBe('user:agent-uuid-1');
  });

  it('should_fall_back_to_ip_tracker_for_anonymous_requests', async () => {
    const tracker = await guard.getTracker({ ip: '10.0.0.1' });
    expect(tracker).toBe('10.0.0.1');
  });

  it('should_isolate_budget_between_users_on_same_ip (AC-429-2语义)', async () => {
    const a = await guard.getTracker({ user: { id: 'user-A' }, ip: '10.0.0.1' });
    const b = await guard.getTracker({ user: { id: 'user-B' }, ip: '10.0.0.1' });
    expect(a).not.toBe(b); // 同IP不同用户 → 预算桶隔离
  });

  it('should_share_budget_across_routes_prefix_for_same_user_shape (键形状钉)', async () => {
    // 键形状=user:{id}（route维度由throttler generateKey拼接, 此处钉tracker半键形状）
    const t = await guard.getTracker({ user: { id: 'u1' } });
    expect(t).toMatch(/^user:/);
  });
});
