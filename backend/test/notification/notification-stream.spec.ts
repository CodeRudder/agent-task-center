import { Test } from '@nestjs/testing';
import { NotificationStreamService } from '../../src/modules/notification/notification-stream.service';
import { NotificationController } from '../../src/modules/notification/notification.controller';
import { NotificationService } from '../../src/modules/notification/notification.service';

/**
 * v1.0.13 SSE批（T1-1传输层；scope稿md5 aebbb9f8会签）:
 * - 连接注册表: 订阅/解绑幂等、同user多连接fan-out、跨user零串扰、单listener异常不阻断
 * - 控制器流: notification.created纯失效信号{id,type,createdAt} / heartbeat 20s / teardown清理
 * - 无replay: 订阅前发布不投递
 */
const signal = (id: string) => ({ id, type: 'task_assigned', createdAt: new Date('2026-12-06T10:00:00Z') });

describe('NotificationStreamService connection registry (v1.0.13 SSE)', () => {
  let svc: NotificationStreamService;

  beforeEach(() => {
    svc = new NotificationStreamService();
  });

  it('should_subscribe_and_deliver_signal_to_the_target_user_only', () => {
    const received: unknown[] = [];
    svc.subscribe('u1', (s) => received.push(s));
    svc.publishToUser('u1', signal('n1'));
    svc.publishToUser('u2', signal('n2'));
    expect(received).toEqual([signal('n1')]);
  });

  it('should_fan_out_to_all_concurrent_connections_of_same_user', () => {
    const a: unknown[] = [];
    const b: unknown[] = [];
    svc.subscribe('u1', (s) => a.push(s));
    const unsubB = svc.subscribe('u1', (s) => b.push(s));
    svc.publishToUser('u1', signal('n3'));
    unsubB();
    svc.publishToUser('u1', signal('n4'));
    expect(a).toEqual([signal('n3'), signal('n4')]);
    expect(b).toEqual([signal('n3')]);
  });

  it('should_unsubscribe_idempotently_and_zero_registry_when_last_leaves', () => {
    const unsub = svc.subscribe('u1', () => undefined);
    expect(svc.connectionCount('u1')).toBe(1);
    unsub();
    unsub();
    expect(svc.connectionCount('u1')).toBe(0);
    svc.publishToUser('u1', signal('n5'));
  });

  it('should_not_replay_signals_published_before_subscription', () => {
    svc.publishToUser('u1', signal('n6'));
    const received: unknown[] = [];
    svc.subscribe('u1', (s) => received.push(s));
    expect(received).toEqual([]);
  });

  it('should_not_block_other_listeners_when_one_listener_throws', () => {
    const good: unknown[] = [];
    svc.subscribe('u1', () => {
      throw new Error('dead connection');
    });
    svc.subscribe('u1', (s) => good.push(s));
    expect(() => svc.publishToUser('u1', signal('n7'))).not.toThrow();
    expect(good).toEqual([signal('n7')]);
  });
});

describe('NotificationController SSE stream (v1.0.13 T1-1)', () => {
  const svc = {
    findAll: jest.fn(),
    getUnreadCount: jest.fn(),
  } as any;
  let controller: NotificationController;
  const stream = new NotificationStreamService();

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      controllers: [NotificationController],
    })
      .useMocker((token) => (token === NotificationService ? svc : token === NotificationStreamService ? stream : jest.fn()))
      .compile();
    controller = module.get(NotificationController);
  });

  it('should_emit_notification_created_invalidation_signal_with_pure_payload', () => {
    const received: any[] = [];
    const sub = controller.stream({ user: { id: 'u9' } } as any).subscribe((m) => received.push(m));
    stream.publishToUser('u9', { id: 'n8', type: 'comment_mention', createdAt: new Date('2026-12-06T11:00:00Z') });
    sub.unsubscribe();

    const created = received.filter((m) => m.event === 'notification.created');
    expect(created).toHaveLength(1);
    expect(created[0].data).toEqual({
      id: 'n8',
      type: 'comment_mention',
      createdAt: new Date('2026-12-06T11:00:00Z'),
    });
    expect(Object.keys(created[0].data).sort()).toEqual(['createdAt', 'id', 'type']);
  });

  it('should_emit_heartbeat_every_20s_and_stop_after_teardown', async () => {
    jest.useFakeTimers();
    try {
      const received: any[] = [];
      const sub = controller.stream({ user: { id: 'u9' } } as any).subscribe((m) => received.push(m));
      jest.advanceTimersByTime(20_000);
      jest.advanceTimersByTime(20_000);
      const heartbeats = received.filter((m) => m.event === 'heartbeat');
      expect(heartbeats).toHaveLength(2);

      sub.unsubscribe();
      jest.advanceTimersByTime(60_000);
      expect(received.filter((m) => m.event === 'heartbeat')).toHaveLength(2);
      expect(stream.connectionCount('u9')).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('should_release_registry_slot_on_teardown', () => {
    const sub = controller.stream({ user: { id: 'u7' } } as any).subscribe(() => undefined);
    expect(stream.connectionCount('u7')).toBe(1);
    sub.unsubscribe();
    expect(stream.connectionCount('u7')).toBe(0);
  });
});
