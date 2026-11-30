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
    // P3(backlog#3a): 拒绝路径400化 - 控制器抛BadRequestException(全局过滤器→HTTP 400)
    await expect(
      ctrl.updateStatus({ user: { id: 'a1' } } as any, { status: 'online' }),
    ).rejects.toThrow('status仅允许: idle/busy/offline');
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('should_reject_empty_status_with_400_when_body_missing', async () => {
    await expect(
      ctrl.updateStatus({ user: { id: 'a1' } } as any, {} as any),
    ).rejects.toThrow('status仅允许');
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('should_reject_with_404_when_agent_not_found', async () => {
    repo.findOne.mockResolvedValueOnce(null);
    await expect(
      ctrl.updateStatus({ user: { id: 'ghost' } } as any, { status: 'idle' }),
    ).rejects.toThrow('Agent不存在');
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('should_reject_with_404_when_agent_missing_on_get_me', async () => {
    // 邻居债并入: GET /agent/me agent-gone 200+body-error -> 404
    repo.findOne.mockResolvedValueOnce(null);
    await expect(ctrl.me({ user: { id: 'ghost' } } as any)).rejects.toThrow('Agent不存在');
    expect(repo.save).not.toHaveBeenCalled();
  });
});
