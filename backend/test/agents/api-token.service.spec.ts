import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { ApiTokenService } from '../../src/modules/agents/services/api-token.service';
import { Agent } from '../../src/modules/agents/entities/agent.entity';
import { createHash } from 'crypto';
import { getRedisConnectionToken } from '@nestjs-modules/ioredis';

describe('ApiTokenService (V5 Sprint 1 - ADR-002)', () => {
  let service: ApiTokenService;
  let mockRepo: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
  };
  let mockRedis: { get: jest.Mock; setex: jest.Mock; del: jest.Mock };

  const sha256 = (v: string) => createHash('sha256').update(v, 'utf8').digest('hex');

  const mockAgent = {
    id: 'agent-uuid-1',
    name: 'Dev1',
    role: 'worker_agent',
    apiTokenHash: null as string | null,
    tokenKeyId: null as string | null,
    apiTokenExpiresAt: null as Date | null,
    lastApiAccessAt: null as Date | null,
  };

  beforeEach(async () => {
    mockRepo = {
      findOne: jest.fn(),
      create: jest.fn(),
      save: jest.fn().mockImplementation(async (a) => a),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    mockRedis = {
      get: jest.fn().mockResolvedValue(null),
      setex: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApiTokenService,
        { provide: getRepositoryToken(Agent), useValue: mockRepo },
        { provide: getRedisConnectionToken(), useValue: mockRedis },
      ],
    }).compile();

    service = module.get<ApiTokenService>(ApiTokenService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('generateApiToken', () => {
    it('should_generate_token_in_at_keyid_secret_format_when_agent_exists', async () => {
      mockRepo.findOne.mockResolvedValue({ ...mockAgent });

      const result = await service.generateApiToken('agent-uuid-1');

      // 格式: at_<keyId 8位>_<secret>
      expect(result.token).toMatch(/^at_[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]{43}$/);
      expect(result.keyId).toHaveLength(8);
      expect(result.token).toContain(`at_${result.keyId}_`);
      expect(result.expiresAt).toBeInstanceOf(Date);
    });

    it('should_store_only_sha256_hash_and_never_plaintext_when_generating', async () => {
      const agent = { ...mockAgent };
      mockRepo.findOne.mockResolvedValue(agent);

      const result = await service.generateApiToken('agent-uuid-1');

      expect(agent.apiTokenHash).toBe(sha256(result.token));
      expect(agent.tokenKeyId).toBe(result.keyId);
      // 明文不得出现在持久化字段中
      expect(JSON.stringify(agent)).not.toContain(result.token);
      expect(mockRepo.save).toHaveBeenCalledWith(agent);
    });

    it('should_set_default_expiry_365_days_when_not_specified', async () => {
      const agent = { ...mockAgent };
      mockRepo.findOne.mockResolvedValue(agent);

      await service.generateApiToken('agent-uuid-1');

      const expected = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
      expect(agent.apiTokenExpiresAt!.getTime()).toBeGreaterThan(
        expected.getTime() - 60_000,
      );
    });

    it('should_support_never_expiry_when_expiresInDays_is_zero', async () => {
      const agent = { ...mockAgent };
      mockRepo.findOne.mockResolvedValue(agent);

      const result = await service.generateApiToken('agent-uuid-1', 0);
      expect(result.expiresAt).toBeNull();
      expect(agent.apiTokenExpiresAt).toBeNull();
    });

    it('should_generate_unique_tokens_on_each_call', async () => {
      mockRepo.findOne.mockResolvedValue({ ...mockAgent });
      const t1 = await service.generateApiToken('agent-uuid-1');
      const t2 = await service.generateApiToken('agent-uuid-1');
      expect(t1.token).not.toBe(t2.token);
      expect(t1.keyId).not.toBe(t2.keyId);
    });

    it('should_throw_not_found_when_agent_missing', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await expect(service.generateApiToken('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('validateApiToken', () => {
    it('should_validate_by_sha256_hash_lookup_when_token_valid', async () => {
      const raw = 'at_abcdefgh_'.concat('s'.repeat(43));
      mockRepo.findOne.mockImplementation(({ where }) => {
        if (where.apiTokenHash === sha256(raw)) {
          return Promise.resolve({ ...mockAgent, apiTokenHash: sha256(raw) });
        }
        return Promise.resolve(null);
      });

      const payload = await service.validateApiToken(raw);
      expect(payload).toEqual({
        agentId: 'agent-uuid-1',
        agentName: 'Dev1',
        role: 'worker_agent',
      });
      // 唯一索引O(1)查找：按hash查询而非逐行比对
      expect(mockRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ where: { apiTokenHash: sha256(raw) } }),
      );
    });

    it('should_return_null_when_token_hash_not_found', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const raw = 'at_zzzzzzzz_'.concat('x'.repeat(43));
      expect(await service.validateApiToken(raw)).toBeNull();
    });

    it('should_return_null_when_token_expired', async () => {
      const raw = 'at_abcdefgh_'.concat('s'.repeat(43));
      mockRepo.findOne.mockResolvedValue({
        ...mockAgent,
        apiTokenExpiresAt: new Date(Date.now() - 1000),
      });
      expect(await service.validateApiToken(raw)).toBeNull();
    });

    it('should_validate_when_expiry_is_null_never_expires', async () => {
      const raw = 'at_abcdefgh_'.concat('s'.repeat(43));
      mockRepo.findOne.mockResolvedValue({
        ...mockAgent,
        apiTokenHash: sha256(raw),
        apiTokenExpiresAt: null,
      });
      expect(await service.validateApiToken(raw)).not.toBeNull();
    });

    it('should_reject_tokens_with_wrong_prefix_immediately', async () => {
      expect(await service.validateApiToken('agt_legacy_token')).toBeNull();
      expect(await service.validateApiToken('')).toBeNull();
      expect(mockRepo.findOne).not.toHaveBeenCalled();
    });
  });

  describe('revokeApiToken', () => {
    it('should_clear_hash_keyid_and_expiry_when_revoking', async () => {
      const agent = {
        ...mockAgent,
        apiTokenHash: sha256('at_x_y'),
        tokenKeyId: 'abcdefgh',
        apiTokenExpiresAt: new Date(),
      };
      mockRepo.findOne.mockResolvedValue(agent);

      await service.revokeApiToken('agent-uuid-1');

      expect(agent.apiTokenHash).toBeNull();
      expect(agent.tokenKeyId).toBeNull();
      expect(agent.apiTokenExpiresAt).toBeNull();
      expect(mockRepo.save).toHaveBeenCalledWith(agent);
    });

    it('should_throw_not_found_when_agent_missing', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      await expect(service.revokeApiToken('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('regenerateApiToken', () => {
    it('should_invalidate_old_and_issue_new_token_when_regenerating', async () => {
      const agent: any = {
        ...mockAgent,
        apiTokenHash: sha256('at_oldkey01_'.concat('o'.repeat(43))),
        tokenKeyId: 'oldkey01',
        apiTokenExpiresAt: new Date(),
      };
      mockRepo.findOne.mockResolvedValue(agent);

      const result = await service.regenerateApiToken('agent-uuid-1');

      expect(result.token).toMatch(/^at_[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]{43}$/);
      expect(result.keyId).not.toBe('oldkey01');
      // 旧哈希已被新哈希覆盖
      expect(agent.apiTokenHash).toBe(sha256(result.token));
      expect(agent.apiTokenHash).not.toBe(sha256('at_oldkey01_'.concat('o'.repeat(43))));
    });
  });

  describe('validateApiTokenCached (Sprint 2 Redis缓存)', () => {
    const rawToken = 'at_cache01_'.concat('c'.repeat(43));
    const tokenHash = sha256(rawToken);
    const cacheKey = `v5:agent_token:${tokenHash}`;
    const payload = { agentId: 'agent-uuid-1', agentName: 'Dev1', role: 'worker_agent' };

    it('should_return_cached_payload_without_db_when_cache_hit', async () => {
      mockRedis.get.mockResolvedValue(JSON.stringify(payload));

      const result = await service.validateApiTokenCached(rawToken);

      expect(result).toEqual(payload);
      expect(mockRepo.findOne).not.toHaveBeenCalled();
    });

    it('should_query_db_and_backfill_cache_with_ttl90_when_cache_miss', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRepo.findOne.mockResolvedValue({
        ...mockAgent,
        apiTokenHash: tokenHash,
        apiTokenExpiresAt: null,
      });

      const result = await service.validateApiTokenCached(rawToken);

      expect(result).toEqual(payload);
      expect(mockRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ where: { apiTokenHash: tokenHash } }),
      );
      expect(mockRedis.setex).toHaveBeenCalledWith(cacheKey, 90, JSON.stringify(payload));
    });

    it('should_fall_back_to_db_when_redis_get_throws', async () => {
      mockRedis.get.mockRejectedValue(new Error('redis down'));
      mockRepo.findOne.mockResolvedValue({
        ...mockAgent,
        apiTokenHash: tokenHash,
        apiTokenExpiresAt: null,
      });

      const result = await service.validateApiTokenCached(rawToken);
      expect(result).toEqual(payload);
      expect(mockRedis.setex).toHaveBeenCalled();
    });

    it('should_not_cache_when_payload_invalid', async () => {
      mockRedis.get.mockResolvedValue(null);
      mockRepo.findOne.mockResolvedValue(null);

      const result = await service.validateApiTokenCached(rawToken);
      expect(result).toBeNull();
      expect(mockRedis.setex).not.toHaveBeenCalled();
    });
  });

  describe('撤销缓存DEL (Sprint 2)', () => {
    it('should_del_cache_key_of_old_hash_when_revoking', async () => {
      const oldHash = sha256('at_oldhash_'.concat('o'.repeat(43)));
      const agent = { ...mockAgent, apiTokenHash: oldHash, tokenKeyId: 'oldhash00' };
      mockRepo.findOne.mockResolvedValue(agent);

      await service.revokeApiToken('agent-uuid-1');

      expect(mockRedis.del).toHaveBeenCalledWith(`v5:agent_token:${oldHash}`);
    });

    it('should_skip_del_when_no_hash_stored', async () => {
      mockRepo.findOne.mockResolvedValue({ ...mockAgent, apiTokenHash: null });
      await service.revokeApiToken('agent-uuid-1');
      expect(mockRedis.del).not.toHaveBeenCalled();
    });

    it('should_not_break_revocation_when_redis_del_throws', async () => {
      const agent = { ...mockAgent, apiTokenHash: sha256('x'), tokenKeyId: 'k' };
      mockRepo.findOne.mockResolvedValue(agent);
      mockRedis.del.mockRejectedValue(new Error('redis down'));

      await expect(service.revokeApiToken('agent-uuid-1')).resolves.not.toThrow();
      expect(agent.apiTokenHash).toBeNull();
    });
  });

  describe('last_used_at节流写入 (Sprint 2)', () => {
    it('should_write_once_on_first_use_then_throttle_subsequent_calls', async () => {
      const rawToken = 'at_throttle_'.concat('t'.repeat(43));
      mockRepo.findOne.mockResolvedValue({
        ...mockAgent,
        apiTokenHash: sha256(rawToken),
        apiTokenExpiresAt: null,
      });

      await service.validateApiToken(rawToken); // 首次：记录初始活跃
      await service.validateApiToken(rawToken); // 5分钟窗口内：不写
      await service.validateApiToken(rawToken);

      expect(mockRepo.update).toHaveBeenCalledTimes(1);
      expect(mockRepo.update).toHaveBeenCalledWith('agent-uuid-1', expect.anything());
    });

    it('should_throttle_write_until_50_requests_reached', async () => {
      const rawToken = 'at_throttle2_'.concat('t'.repeat(43));
      mockRepo.findOne.mockResolvedValue({
        ...mockAgent,
        apiTokenHash: sha256(rawToken),
        apiTokenExpiresAt: null,
      });

      for (let i = 0; i < 50; i++) {
        await service.validateApiToken(rawToken);
      }
      expect(mockRepo.update).toHaveBeenCalledTimes(1);
      expect(mockRepo.update).toHaveBeenCalledWith('agent-uuid-1', expect.anything());
    });
  });

  describe('generate防御性evict (Architect Review P3)', () => {
    it('should_evict_old_hash_cache_when_generate_overwrites_existing_token', async () => {
      const oldHash = sha256('at_prevhash_'.concat('o'.repeat(43)));
      const agent = { ...mockAgent, apiTokenHash: oldHash, tokenKeyId: 'prevhash0' };
      mockRepo.findOne.mockResolvedValue(agent);

      const result = await service.generateApiToken('agent-uuid-1');

      expect(mockRedis.del).toHaveBeenCalledWith(`v5:agent_token:${oldHash}`);
      expect(agent.apiTokenHash).toBe(sha256(result.token));
    });

    it('should_skip_evict_when_no_previous_token', async () => {
      mockRepo.findOne.mockResolvedValue({ ...mockAgent, apiTokenHash: null });
      await service.generateApiToken('agent-uuid-1');
      expect(mockRedis.del).not.toHaveBeenCalled();
    });
  });
});
