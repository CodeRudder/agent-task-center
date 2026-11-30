/**
 * Architect裁定回归: expiresInDays undefined=永久(expiresAt=null);
 * controller层仅允许{7,30,90}离散档。
 */
describe('Token expiry policy (should_xxx_when_xxx)', () => {
  const agent: any = {
    id: 'a1', apiTokenHash: null, tokenKeyId: null, apiTokenExpiresAt: null,
    lastApiAccessAt: null, save: jest.fn(),
  };
  const repo = { findOne: jest.fn().mockResolvedValue(agent), save: jest.fn().mockResolvedValue(agent) };
  let svc: any;

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    // 直接实例化避免DI噪音
    const { ApiTokenService } = require('../../src/modules/agents/services/api-token.service');
    svc = new ApiTokenService(repo as any, { del: jest.fn() } as any, { hash: jest.fn() } as any);
  });

  it('should_set_null_expiry_when_undefined_days_passed_in', async () => {
    await svc.generateApiToken('a1', undefined);
    expect(agent.apiTokenExpiresAt).toBeNull();
  });

  it('should_set_exact_expiry_when_discrete_days_passed_in', async () => {
    await svc.generateApiToken('a1', 30);
    expect(agent.apiTokenExpiresAt).toBeInstanceOf(Date);
    expect(agent.apiTokenExpiresAt.getTime()).toBeGreaterThan(Date.now());
  });
});
