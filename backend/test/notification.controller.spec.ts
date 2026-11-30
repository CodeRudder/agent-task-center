import { Test, TestingModule } from '@nestjs/testing';
import { NotificationController } from '../src/modules/notification/notification.controller';
import { NotificationService } from '../src/modules/notification/notification.service';

/**
 * V5.7 theirs-surface notification controller spec (switch ④).
 * Thin delegation: verify agentId wiring (req.user.id) + batch signature
 * markAsRead(ids[], agentId) + ownership-scoped reads.
 */
describe('NotificationController (V5.7 theirs surface)', () => {
  let controller: NotificationController;
  const svc = {
    findAll: jest.fn().mockResolvedValue({ items: [], total: 0 }),
    getUnreadCount: jest.fn().mockResolvedValue(7),
    create: jest.fn().mockResolvedValue({ id: 'n1' }),
    markAllAsRead: jest.fn().mockResolvedValue({ count: 3 }),
    markAsRead: jest.fn().mockResolvedValue({ count: 2 }),
    removeMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const req = { user: { id: 'agent-uuid-1' } } as any;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [NotificationController],
    })
      .useMocker((token) => (token === NotificationService ? svc : jest.fn()))
      .compile();
    controller = module.get(NotificationController);
  });

  it('should_delegate_findall_with_agent_scope_when_listing', async () => {
    const q = { page: 1, pageSize: 10 } as any;
    await controller.findAll(req, q);
    expect(svc.findAll).toHaveBeenCalledWith('agent-uuid-1', q);
  });

  it('should_return_unread_count_for_agent', async () => {
    const res = await controller.getUnreadCount(req);
    expect(svc.getUnreadCount).toHaveBeenCalledWith('agent-uuid-1');
    expect(res).toEqual({ count: 7 });
  });

  it('should_delegate_markallasread_with_agentid', async () => {
    await controller.markAllAsRead(req);
    expect(svc.markAllAsRead).toHaveBeenCalledWith('agent-uuid-1');
  });

  it('should_delegate_batch_markasread_with_ids_first_agentid_second', async () => {
    const dto = { notificationIds: ['n1', 'n2'] } as any;
    await controller.markAsRead(dto, req);
    expect(svc.markAsRead).toHaveBeenCalledWith(['n1', 'n2'], 'agent-uuid-1');
  });

  it('should_delegate_removemany_with_ownership_agentid', async () => {
    await controller.removeMany({ notificationIds: ['n9'] } as any, req);
    expect(svc.removeMany).toHaveBeenCalledWith(['n9'], 'agent-uuid-1');
  });

  it('should_delegate_create_without_agent_scope', async () => {
    const dto = { recipientId: 'a2', type: 'task_assigned', title: 't', content: 'c' } as any;
    await controller.create(dto);
    expect(svc.create).toHaveBeenCalledWith(dto);
  });
});
