import { AgentRateLimitGuard } from '../../src/common/guards/agent-rate-limit.guard';
import { HttpException } from '@nestjs/common';

describe('AgentRateLimitGuard (V5 Sprint 2 - 读写分离限流)', () => {
  const makeGuard = (redisMock: any) => new AgentRateLimitGuard(redisMock);

  const makeContext = (method: string, userId?: string) => {
    const response = { setHeader: jest.fn() };
    return {
      switchToHttp: () => ({
        getRequest: () => ({ method, user: userId ? { id: userId } : undefined, headers: {}, ip: '10.0.0.1' }),
        getResponse: () => response,
      }),
    } as any;
  };

  const redisMock = () => ({
    incr: jest.fn(),
    expire: jest.fn().mockResolvedValue(1),
    ttl: jest.fn().mockResolvedValue(42),
  });

  it('should_allow_requests_under_read_limit', async () => {
    const r = redisMock();
    r.incr.mockResolvedValue(30);
    const guard = makeGuard(r);
    await expect(guard.canActivate(makeContext('GET', 'a1'))).resolves.toBe(true);
  });

  it('should_throw_429_when_read_limit_30_exceeded', async () => {
    const r = redisMock();
    r.incr.mockResolvedValue(31);
    const guard = makeGuard(r);
    await expect(guard.canActivate(makeContext('GET', 'a1'))).rejects.toMatchObject({ status: 429 });
  });

  it('should_throw_429_when_write_limit_10_exceeded', async () => {
    const r = redisMock();
    r.incr.mockResolvedValue(11);
    const guard = makeGuard(r);
    await expect(guard.canActivate(makeContext('POST', 'a1'))).rejects.toMatchObject({ status: 429 });
  });

  it('should_allow_write_at_exact_limit_10', async () => {
    const r = redisMock();
    r.incr.mockResolvedValue(10);
    const guard = makeGuard(r);
    await expect(guard.canActivate(makeContext('PATCH', 'a1'))).resolves.toBe(true);
  });

  it('should_use_independent_buckets_for_read_and_write', async () => {
    const r = redisMock();
    r.incr
      .mockImplementationOnce(() => Promise.resolve(31))
      .mockImplementationOnce(() => Promise.resolve(1));
    const guard = makeGuard(r);
    await expect(guard.canActivate(makeContext('GET', 'a1'))).rejects.toMatchObject({ status: 429 });
    await expect(guard.canActivate(makeContext('POST', 'a1'))).resolves.toBe(true);
    expect(r.incr).toHaveBeenNthCalledWith(1, 'v5:rl:read:agent:a1');
    expect(r.incr).toHaveBeenNthCalledWith(2, 'v5:rl:write:agent:a1');
  });

  it('should_key_by_agent_id_when_authenticated', async () => {
    const r = redisMock();
    r.incr.mockResolvedValue(1);
    const guard = makeGuard(r);
    await guard.canActivate(makeContext('GET', 'agent-9'));
    expect(r.incr).toHaveBeenCalledWith('v5:rl:read:agent:agent-9');
  });

  it('should_fall_back_to_ip_key_when_unauthenticated', async () => {
    const r = redisMock();
    r.incr.mockResolvedValue(1);
    const guard = makeGuard(r);
    await guard.canActivate(makeContext('GET'));
    expect(r.incr).toHaveBeenCalledWith('v5:rl:read:ip:10.0.0.1');
  });

  it('should_set_retry_after_header_on_429', async () => {
    const r = redisMock();
    r.incr.mockResolvedValue(99);
    r.ttl.mockResolvedValue(37);
    const guard = makeGuard(r);
    const ctx = makeContext('GET', 'a1');
    await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
    const response = ctx.switchToHttp().getResponse();
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', 37);
  });

  it('should_fail_open_when_redis_unavailable', async () => {
    const guard = makeGuard(null);
    await expect(guard.canActivate(makeContext('GET', 'a1'))).resolves.toBe(true);
  });

  it('should_fail_open_when_redis_throws', async () => {
    const r = redisMock();
    r.incr.mockRejectedValue(new Error('connection refused'));
    const guard = makeGuard(r);
    await expect(guard.canActivate(makeContext('GET', 'a1'))).resolves.toBe(true);
  });

  it('should_classify_head_as_read', async () => {
    const r = redisMock();
    r.incr.mockResolvedValue(1);
    const guard = makeGuard(r);
    await guard.canActivate(makeContext('HEAD', 'a1'));
    expect(r.incr).toHaveBeenCalledWith('v5:rl:read:agent:a1');
  });

  it('should_classify_attachment_upload_as_independent_bucket_5_per_min', async () => {
    const r = redisMock();
    r.incr
      .mockImplementationOnce(() => Promise.resolve(5))  // upload桶第5次: 恰好达限
      .mockImplementationOnce(() => Promise.resolve(6)); // 第6次: 超限
    const guard = makeGuard(r);
    const uploadCtx = {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'POST', path: '/api/v1/agent/tasks/t1/attachments', user: { id: 'a1' }, headers: {}, ip: '10.0.0.1' }),
        getResponse: () => ({ setHeader: jest.fn() }),
      }),
    } as any;
    await expect(guard.canActivate(uploadCtx)).resolves.toBe(true);
    await expect(guard.canActivate(uploadCtx)).rejects.toMatchObject({ status: 429 });
    expect(r.incr).toHaveBeenNthCalledWith(1, 'v5:rl:upload:agent:a1');
  });
});
