import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { ApiTokenService } from '../../src/modules/agents/services/api-token.service';
import { Agent } from '../../src/modules/agents/entities/agent.entity';
import { createHash } from 'crypto';

describe('ApiTokenService (V5 Sprint 1 - ADR-002)', () => {
  let service: ApiTokenService;
  let mockRepo: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };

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
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApiTokenService,
        { provide: getRepositoryToken(Agent), useValue: mockRepo },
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
});
