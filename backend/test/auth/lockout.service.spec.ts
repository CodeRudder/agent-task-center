import { Test } from '@nestjs/testing';
import { HttpException } from '@nestjs/common';
import Redis from 'ioredis';
import { LockoutService } from '../../src/modules/auth/lockout.service';
import { getRedisConnectionToken } from '@nestjs-modules/ioredis';

// Lesson #12: module/DI构图; 三硬条件回归(防枚举对称/固定窗/审计) + fail-open + 混合解锁
describe('LockoutService (v1.1.3, Architect三硬条件)', () => {
  let svc: LockoutService;
  const redis = {
    get: jest.fn(),
    incr: jest.fn(),
    expire: jest.fn(),
    set: jest.fn(),
    del: jest.fn(),
    ttl: jest.fn(),
  };
  const EMAIL = 'probe@sprint.local';
  const IP = '10.0.0.9';
  const FK = `lockout:fail:user:${EMAIL}:${IP}`;
  const LK = `lockout:lock:user:${EMAIL}`;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [LockoutService, { provide: getRedisConnectionToken('default'), useValue: redis }],
    }).compile();
    svc = module.get(LockoutService);
  });

  it('should_423_when_lock_key_present', async () => {
    redis.get.mockResolvedValue('1');
    await expect(svc.assertNotLocked(EMAIL, IP)).rejects.toThrow(HttpException);
    try {
      await svc.assertNotLocked(EMAIL, IP);
    } catch (e) {
      expect((e as { getStatus(): number }).getStatus()).toBe(423);
      expect((e as HttpException).message).not.toContain(EMAIL); // 泛化报文
    }
  });

  it('should_set_expire_only_on_first_incr_fixed_window', async () => {
    redis.incr.mockResolvedValueOnce(1);
    await svc.recordFailure(EMAIL, IP);
    expect(redis.expire).toHaveBeenCalledWith(FK, 900); // 硬条件②: 仅INCR==1时设窗
    redis.incr.mockResolvedValueOnce(3);
    redis.expire.mockClear();
    await svc.recordFailure(EMAIL, IP);
    expect(redis.expire).not.toHaveBeenCalled(); // 后续INCR不重设窗
  });

  it('should_engage_lock_at_threshold_and_reset_counter', async () => {
    redis.incr.mockResolvedValue(5); // LOCKOUT_MAX_FAILS默认5
    await svc.recordFailure(EMAIL, IP);
    expect(redis.set).toHaveBeenCalledWith(LK, '1', 'EX', 1800);
    expect(redis.del).toHaveBeenCalledWith(FK);
  });

  it('should_count_nonexistent_usernames_symmetrically', async () => {
    // 硬条件①: recordFailure对不存在用户同样计数 — 对称性由调用方无条件调用保证,
    // 此处锁定行为一致: 同键域同锁
    redis.incr.mockResolvedValue(5);
    await svc.recordFailure('ghost@sprint.local', IP);
    // 同键域结构, 不同名各锁各键 — 行为与存在用户完全一致(对称性本质)
    expect(redis.set).toHaveBeenCalledWith('lockout:lock:user:ghost@sprint.local', '1', 'EX', 1800);
  });

  it('should_fail_open_when_redis_throws', async () => {
    redis.get.mockRejectedValue(new Error('redis down'));
    await expect(svc.assertNotLocked(EMAIL, IP)).resolves.toBeUndefined(); // 放行
    redis.incr.mockRejectedValue(new Error('redis down'));
    await expect(svc.recordFailure(EMAIL, IP)).resolves.toBeUndefined();
  });

  it('should_clear_failures_on_success', async () => {
    await svc.clearFailures(EMAIL, IP);
    expect(redis.del).toHaveBeenCalledWith(FK);
  });

  it('should_audit_manual_unlock_with_operator_and_target', async () => {
    const warn = jest.spyOn(svc['logger'], 'warn').mockImplementation();
    redis.del.mockResolvedValue(1);
    const removed = await svc.adminUnlock(EMAIL, 'admin@x');
    expect(removed).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('LOCKOUT_AUDIT'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('operator=admin@x'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(`target=${EMAIL}`));
  });

  it('should_preview_lock_ttl', async () => {
    redis.get.mockResolvedValue('1');
    redis.ttl.mockResolvedValue(600);
    const r = await svc.preview(EMAIL);
    expect(r).toEqual({ locked: true, ttlSec: 600 });
  });
});
