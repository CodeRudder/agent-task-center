import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Notification } from '../src/modules/notification/entities/notification.entity';
import { User } from '../src/modules/user/entities/user.entity';
import { Agent } from '../src/modules/agents/entities/agent.entity';
import { UserNotificationPreferences } from '../src/modules/notification/entities/user-notification-preferences.entity';
import { NotificationStreamService } from '../src/modules/notification/notification-stream.service';
import { NotificationService } from '../src/modules/notification/notification.service';

/** v1.0.14 P1-recipient：persistAndPublish防御断言（domain-normalization §2a，architect裁定a）
 *  recipientUserId∉users.id域→drop+log(RECIPIENT_DOMAIN_DROP)，不落库不fan-out；
 *  合法域→save+publishToUser照常。分层：本断言=数据正确性；ADR-017 shouldCreate=偏好，职责分离。 */
describe('NotificationService persistAndPublish domain assertion (v1.0.14 P1)', () => {
  let service: NotificationService;
  const notificationRepo = { save: jest.fn() };
  const userRepo = { findOne: jest.fn() };
  const streamSvc = { publishToUser: jest.fn() };

  const base = { type: 'comment_added', title: 't', content: 'c' };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationService,
        { provide: getRepositoryToken(Notification), useValue: notificationRepo },
        { provide: getRepositoryToken(User), useValue: userRepo },
        { provide: getRepositoryToken(Agent), useValue: {} },
        // v1.0.15合流(fa12286)：合法域recipient现经shouldCreate偏好过滤——补findOne默认null=DEFAULT prefs放行
        { provide: getRepositoryToken(UserNotificationPreferences), useValue: { findOne: jest.fn().mockResolvedValue(null) } },
        { provide: NotificationStreamService, useValue: streamSvc },
      ],
    }).compile();
    service = module.get(NotificationService);
  });

  beforeEach(() => jest.clearAllMocks());

  it('should_drop_and_log_when_recipient_not_in_users_domain', async () => {
    userRepo.findOne.mockResolvedValue(null);
    const origLogger = (service as any).logger;
    (service as any).logger = { warn: jest.fn() };
    const result = await (service as any).persistAndPublish({ ...base, recipientUserId: '045d4c73-agent-uuid' });
    expect(result).toBeNull();
    expect(notificationRepo.save).not.toHaveBeenCalled();
    expect(streamSvc.publishToUser).not.toHaveBeenCalled();
    expect((service as any).logger.warn).toHaveBeenCalledWith(expect.stringContaining('RECIPIENT_DOMAIN_DROP'));
    (service as any).logger = origLogger;
  });

  it('should_save_and_publish_when_recipient_in_users_domain', async () => {
    userRepo.findOne.mockResolvedValue({ id: 'u-100' });
    notificationRepo.save.mockResolvedValue({
      id: 'n-1', recipientUserId: 'u-100', type: base.type, createdAt: new Date(),
    });
    const result = await (service as any).persistAndPublish({ ...base, recipientUserId: 'u-100' });
    expect(notificationRepo.save).toHaveBeenCalled();
    expect(streamSvc.publishToUser).toHaveBeenCalledWith('u-100', expect.objectContaining({ id: 'n-1' }));
    expect(result.id).toBe('n-1');
  });

  it('should_save_without_assertion_query_when_recipient_absent', async () => {
    notificationRepo.save.mockResolvedValue({ id: 'n-2', createdAt: new Date() });
    await (service as any).persistAndPublish({ ...base } as any);
    expect(userRepo.findOne).not.toHaveBeenCalled();
    expect(notificationRepo.save).toHaveBeenCalled();
  });
});
