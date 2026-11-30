import { AgentMeController } from '../../src/modules/agent-api/agent-me.controller';

/**
 * Architect Review P1必修回归: SELF_STATUS入参必须映射到entity枚举大写值,
 * 小写值直写会触发pg枚举违规500。
 */
describe('AgentMeController status mapping (should_xxx_when_xxx)', () => {
  let ctrl: AgentMeController;
  const agent: any = { id: 'a1', status: 'OFFLINE', save: jest.fn() };
  const repo = { findOne: jest.fn().mockResolvedValue(agent), save: jest.fn().mockResolvedValue(agent) };
  const statsRepo = { findOne: jest.fn().mockResolvedValue(null) };
  const attachments = { agentUsage: jest.fn().mockResolvedValue(0) };

  beforeEach(() => {
    jest.clearAllMocks();
    ctrl = new AgentMeController(repo as any, statsRepo as any, attachments as any);
  });

  it('should_map_idle_to_ONLINE_when_patch_status', async () => {
    const r = await ctrl.updateStatus({ user: { id: 'a1' } } as any, { status: 'idle' });
    expect(agent.status).toBe('ONLINE');
    expect(r.success).toBe(true);
    expect(repo.save).toHaveBeenCalled();
  });

  it('should_map_busy_and_offline_to_enum_values', async () => {
    agent.status = '';
    await ctrl.updateStatus({ user: { id: 'a1' } } as any, { status: 'busy' });
    expect(agent.status).toBe('BUSY');
    await ctrl.updateStatus({ user: { id: 'a1' } } as any, { status: 'offline' });
    expect(agent.status).toBe('OFFLINE');
  });

  it('should_reject_unknown_status_without_write', async () => {
    const r = await ctrl.updateStatus({ user: { id: 'a1' } } as any, { status: 'online' });
    expect(r.success).toBe(false);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
