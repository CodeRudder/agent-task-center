import { getRepositoryToken } from '@nestjs/typeorm';
import { Agent } from '../../src/modules/agents/entities/agent.entity';
import { TokenExpirySweeperService } from '../../src/modules/agents/services/token-expiry-sweeper.service';

/**
 * W2-B1 覆盖率补齐: TokenExpirySweeperService sweep循环（基线行覆盖50%）
 * 分支: 到期清扫+缓存DEL / 未到期跳过 / 空hash跳过 / Redis可选(无Redis不炸)
 */
describe('TokenExpirySweeperService', () => {
  let svc: TokenExpirySweeperService;
  let agentRepo: { find: jest.Mock; save: jest.Mock };
  let redis: { del: jest.Mock };

  const agentWithToken = (over: Partial<Agent> = {}): Agent =>
    ({
      id: 'ag1',
      name: 'dev1',
      apiTokenHash: 'hash-abc',
      apiTokenExpiresAt: new Date(Date.now() - 60_000), // 已过期
      ...over,
    }) as Agent;

  beforeEach(async () => {
    agentRepo = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (x) => x),
    };
    redis = { del: jest.fn().mockResolvedValue(1) };
    // @Optional() @InjectRedis() — 直接构造注入Redis实例
    svc = new TokenExpirySweeperService(agentRepo as any, redis as any);
  });

  it('should_clear_hash_and_expiry_and_del_cache_when_token_expired', async () => {
    agentRepo.find.mockResolvedValue([agentWithToken()]);

    await svc.sweep();

    expect(agentRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ apiTokenExpiresAt: expect.anything() }),
      }),
    );
    expect(agentRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ apiTokenHash: null, apiTokenExpiresAt: null }),
    );
    expect(redis.del).toHaveBeenCalledWith('v5:agent_token:hash-abc');
  });

  it('should_skip_unexpired_tokens_when_expiry_in_future', async () => {
    agentRepo.find.mockResolvedValue([
      agentWithToken({ apiTokenExpiresAt: new Date(Date.now() + 60_000) }),
    ]);

    await svc.sweep();

    expect(agentRepo.save).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('should_skip_agents_with_null_hash_even_when_expiry_passed', async () => {
    agentRepo.find.mockResolvedValue([
      agentWithToken({ apiTokenHash: null, apiTokenExpiresAt: new Date(Date.now() - 1000) }),
    ]);

    await svc.sweep();

    expect(agentRepo.save).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
  });

  it('should_sweep_multiple_expired_agents_and_del_each_cache_key', async () => {
    agentRepo.find.mockResolvedValue([
      agentWithToken({ id: 'a', apiTokenHash: 'h1' }),
      agentWithToken({ id: 'b', apiTokenHash: 'h2' }),
    ]);

    await svc.sweep();

    expect(agentRepo.save).toHaveBeenCalledTimes(2);
    expect(redis.del).toHaveBeenCalledTimes(2);
    expect(redis.del).toHaveBeenCalledWith('v5:agent_token:h1');
    expect(redis.del).toHaveBeenCalledWith('v5:agent_token:h2');
  });

  it('should_not_crash_without_redis_when_sweeping', async () => {
    agentRepo.find.mockResolvedValue([agentWithToken()]);
    const bareSvc = new TokenExpirySweeperService(agentRepo as any, null);

    await bareSvc.sweep();

    expect(agentRepo.save).toHaveBeenCalledTimes(1); // 清扫照常, 仅无缓存DEL
  });
});
