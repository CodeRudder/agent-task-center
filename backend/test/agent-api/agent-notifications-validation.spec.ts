import { AgentNotificationsController } from '../../src/modules/agent-api/agent-notifications.controller';
import { NotificationController } from '../../src/modules/notification/notification.controller';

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

  // BUG-2026-12-03-03 (v1.4卫生批): POST /agent/notifications/read Nest @Post默认201
  // vs @ApiResponse声明200漂移。契约钉：@HttpCode(HttpStatus.OK)元数据=200，
  // 覆盖该端点全部成功返回路径（markAll分支+notificationIds分支统一200，QA矩阵判据）。
  it('should_declare_httpcode_200_on_markread_handler_when_aligning_impl_with_api_declaration (BUG-03-03)', () => {
    const code: number | undefined = Reflect.getMetadata(
      '__httpCode__',
      AgentNotificationsController.prototype.markAsRead,
    );
    expect(code).toBe(200);
  });
});

// BUG-2026-12-03-03同构扩面 (v1.4卫生批): notification平面三候选端点
// read-all / mark-read / :id/read 均为 @Post默认201 vs @ApiResponse声明200漂移，
// 各加 @HttpCode(HttpStatus.OK) 对齐。契约钉：handler __httpCode__元数据=200，
// 锁定实现↔声明对齐（写法参照上方BUG-03-03钉）。
describe('NotificationController BUG-03-03 expand pins (read-all/mark-read/:id/read)', () => {
  it.each([
    ['read-all', 'markAllAsRead'],
    ['mark-read', 'markAsRead'],
    [':id/read', 'markSingleAsRead'],
  ])('should_declare_httpcode_200_on_%s_handler (BUG-03-03 expand)', (_route, handler) => {
    const code: number | undefined = Reflect.getMetadata(
      '__httpCode__',
      NotificationController.prototype[handler as keyof NotificationController] as (
        ...args: unknown[]
      ) => unknown,
    );
    expect(code).toBe(200);
  });
});
