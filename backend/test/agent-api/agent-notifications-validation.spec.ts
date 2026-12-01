import { AgentNotificationsController } from '../../src/modules/agent-api/agent-notifications.controller';

/**
 * P3卫生件邻居债并入(Architect批准): 空notificationIds+非markAll
 * 从200+body-error归一为HTTP 400(BadRequestException+全局envelope)。
 */
describe('AgentNotificationsController markRead validation (should_xxx_when_xxx)', () => {
  const svc = {
    markAllAsRead: jest.fn().mockResolvedValue({ count: 3 }),
    markAsRead: jest.fn().mockResolvedValue({ count: 0 }),
  };
  let ctrl: AgentNotificationsController;

  beforeEach(() => {
    jest.clearAllMocks();
    ctrl = new AgentNotificationsController(svc as any);
  });

  it('should_pass_through_when_markAll_true', async () => {
    const r = await (ctrl as any).markAsRead({ markAll: true } as any, { user: { id: 'a1' } });
    expect(svc.markAllAsRead).toHaveBeenCalledWith('a1');
    expect(r.success).toBe(true);
  });

  it('should_delegate_when_notificationIds_provided', async () => {
    const r = await (ctrl as any).markAsRead(
      { notificationIds: ['n1', 'n2'], markAll: false } as any,
      { user: { id: 'a1' } },
    );
    expect(svc.markAsRead).toHaveBeenCalledWith(['n1', 'n2'], 'a1');
    expect(r.success).toBe(true);
  });

  it('should_throw_400_when_empty_ids_and_no_markAll', async () => {
    await expect(
      (ctrl as any).markAsRead({ notificationIds: [] } as any, { user: { id: 'a1' } }),
    ).rejects.toThrow('请提供notificationIds或设置markAll为true');
    expect(svc.markAsRead).not.toHaveBeenCalled();
    expect(svc.markAllAsRead).not.toHaveBeenCalled();
  });

  it('should_throw_400_when_body_empty', async () => {
    await expect((ctrl as any).markAsRead({} as any, { user: { id: 'a1' } })).rejects.toThrow(
      '请提供notificationIds或设置markAll为true',
    );
  });
});
