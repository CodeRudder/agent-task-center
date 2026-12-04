import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { AgentsController } from '../../src/modules/agents/agents.controller';
import { AgentsService } from '../../src/modules/agents/agents.service';
import { ApiTokenService } from '../../src/modules/agents/services/api-token.service';
import { AgentStatus, AgentType } from '../../src/modules/agents/entities/agent.entity';

/**
 * W2-B1 覆盖率补齐: AgentsController端点薄层（基线行覆盖54%）
 * 委托验证 + token端点expiresInDays白名单校验分支
 */
describe('AgentsController', () => {
  let ctl: AgentsController;
  let agentsService: {
    findAll: jest.Mock;
    getLoadSummary: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
  };
  let apiTokenService: {
    generateApiToken: jest.Mock;
    revokeApiToken: jest.Mock;
    regenerateApiToken: jest.Mock;
  };

  const dtoStub = { id: 'ag1', name: 'dev1' } as any;
  const expDate = new Date('2027-01-01T00:00:00Z');

  beforeEach(async () => {
    agentsService = {
      findAll: jest.fn().mockResolvedValue({ items: [], total: 0, page: 1, limit: 10 }),
      getLoadSummary: jest.fn().mockResolvedValue({ online: 1, offline: 0, busy: 0, totalAgents: 1, totalLoad: 0, avgLoadPercentage: 0 }),
      findOne: jest.fn().mockResolvedValue(dtoStub),
      create: jest.fn().mockResolvedValue(dtoStub),
      update: jest.fn().mockResolvedValue(dtoStub),
    };
    apiTokenService = {
      generateApiToken: jest.fn().mockResolvedValue({ token: 'at_k_s', keyId: 'k', expiresAt: expDate }),
      revokeApiToken: jest.fn().mockResolvedValue(undefined),
      regenerateApiToken: jest.fn().mockResolvedValue({ token: 'at_k2_s2', keyId: 'k2', expiresAt: null }),
    };
    const module = await Test.createTestingModule({
      providers: [
        AgentsController,
        { provide: AgentsService, useValue: agentsService },
        { provide: ApiTokenService, useValue: apiTokenService },
      ],
    }).compile();
    ctl = module.get(AgentsController);
  });

  it('should_delegate_findAll_with_query_when_list_called', async () => {
    const query = { page: 2, limit: 5, status: AgentStatus.ONLINE, type: AgentType.QA, search: 'x' } as any;
    const result = await ctl.findAll(query);
    expect(agentsService.findAll).toHaveBeenCalledWith(query);
    expect(result.total).toBe(0);
  });

  it('should_delegate_getLoadSummary_when_summary_called', async () => {
    const result = await ctl.getLoadSummary();
    expect(agentsService.getLoadSummary).toHaveBeenCalledTimes(1);
    expect(result.totalAgents).toBe(1);
  });

  it('should_delegate_findOne_with_uuid_when_detail_called', async () => {
    const result = await ctl.findOne('11111111-1111-1111-1111-111111111111');
    expect(agentsService.findOne).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111');
    expect(result).toBe(dtoStub);
  });

  it('should_delegate_create_with_body_when_post_called', async () => {
    const body = { name: 'n1', type: AgentType.DEVELOPER } as any;
    const result = await ctl.create(body);
    expect(agentsService.create).toHaveBeenCalledWith(body);
    expect(result).toBe(dtoStub);
  });

  it('should_delegate_update_with_id_and_body_when_put_called', async () => {
    const body = { name: 'n2' } as any;
    const result = await ctl.update('22222222-2222-2222-2222-222222222222', body);
    expect(agentsService.update).toHaveBeenCalledWith('22222222-2222-2222-2222-222222222222', body);
    expect(result).toBe(dtoStub);
  });

  describe('generateApiToken', () => {
    const uuid = '33333333-3333-3333-3333-333333333333';

    it('should_return_isofrom_expiresAt_when_token_generated', async () => {
      const result = await ctl.generateApiToken(uuid, { expiresInDays: 7 });
      expect(apiTokenService.generateApiToken).toHaveBeenCalledWith(uuid, 7);
      expect(result).toEqual({ token: 'at_k_s', keyId: 'k', expiresAt: expDate.toISOString() });
    });

    it('should_return_null_expiresAt_when_generated_token_permanent', async () => {
      apiTokenService.generateApiToken.mockResolvedValue({ token: 'at_p', keyId: 'kp', expiresAt: null });
      const result = await ctl.generateApiToken(uuid, {});
      expect(result.expiresAt).toBeNull();
    });

    it('should_pass_undefined_days_when_body_empty', async () => {
      await ctl.generateApiToken(uuid);
      expect(apiTokenService.generateApiToken).toHaveBeenCalledWith(uuid, undefined);
    });

    it.each([1, 8, 31, 90.5])('should_throw_400_when_expiresInDays_%s_not_in_whitelist', async (bad) => {
      const err = await ctl.generateApiToken(uuid, { expiresInDays: bad as any }).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toBe('expiresInDays仅允许: 7/30/90');
      expect(apiTokenService.generateApiToken).not.toHaveBeenCalled();
    });

    it.each([7, 30, 90])('should_accept_expiresInDays_%s_whitelisted', async (good) => {
      await ctl.generateApiToken(uuid, { expiresInDays: good });
      expect(apiTokenService.generateApiToken).toHaveBeenCalledWith(uuid, good);
    });
  });

  describe('revokeApiToken', () => {
    it('should_revoke_and_return_message_with_200_semantics', async () => {
      const uuid = '44444444-4444-4444-4444-444444444444';
      const result = await ctl.revokeApiToken(uuid);
      expect(apiTokenService.revokeApiToken).toHaveBeenCalledWith(uuid);
      expect(result).toEqual({ message: 'API Token revoked successfully' });
    });
  });

  describe('regenerateApiToken', () => {
    const uuid = '55555555-5555-5555-5555-555555555555';

    it('should_delegate_and_map_null_expiry_when_regenerated', async () => {
      const result = await ctl.regenerateApiToken(uuid, { expiresInDays: 30 });
      expect(apiTokenService.regenerateApiToken).toHaveBeenCalledWith(uuid, 30);
      expect(result).toEqual({ token: 'at_k2_s2', keyId: 'k2', expiresAt: null });
    });

    it('should_throw_400_when_regen_expiresInDays_not_whitelisted', async () => {
      const err = await ctl.regenerateApiToken(uuid, { expiresInDays: 365 }).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(apiTokenService.regenerateApiToken).not.toHaveBeenCalled();
    });
  });
});
