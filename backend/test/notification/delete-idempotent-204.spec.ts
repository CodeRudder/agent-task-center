import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ForbiddenException } from '@nestjs/common';
import { NotificationService } from '../../src/modules/notification/notification.service';
import { Notification } from '../../src/modules/notification/entities/notification.entity';
import { UserNotificationPreferences } from '../../src/modules/notification/entities/user-notification-preferences.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { Agent } from '../../src/modules/agents/entities/agent.entity';
import { NotificationStreamService } from '../../src/modules/notification/notification-stream.service';

/**
 * v1.0.13 P3-01 DELETE幂等口径（终裁2026-12-06，随SSE批统一204）:
 * - 不存在/已删除 → 静默返回（控制器@HttpCode(204)），不抛404（防存在性探测，AC-D1）
 * - 存在但他人所有 → 403 RBAC语义保留（S5口径不变）
 * - removeMany批量计数语义不变（FE批删Toast对比count，AC-D2）
 */
describe('NotificationService.remove idempotency (v1.0.13 P3-01, 204口径)', () => {
  let svc: NotificationService;
  let notificationRepo: { findOne: jest.Mock; remove: jest.Mock };

  const buildModule = () =>
    Test.createTestingModule({
      providers: [
        NotificationService,
        { provide: getRepositoryToken(Notification), useValue: notificationRepo },
        { provide: getRepositoryToken(User), useValue: {} },
        { provide: getRepositoryToken(Agent), useValue: {} },
        { provide: getRepositoryToken(UserNotificationPreferences), useValue: {} },
        NotificationStreamService,
      ],
    }).compile();

  beforeEach(async () => {
    jest.clearAllMocks();
    notificationRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      remove: jest.fn(async () => undefined),
    };
    svc = (await buildModule()).get(NotificationService);
  });

  it('should_resolve_silently_when_notification_already_deleted_or_unknown', async () => {
    notificationRepo.findOne.mockResolvedValue(null);
    await expect(svc.remove('n-missing', 'u1')).resolves.toBeUndefined();
    expect(notificationRepo.remove).not.toHaveBeenCalled();
  });

  it('should_remove_owned_notification_for_owner', async () => {
    notificationRepo.findOne.mockResolvedValue({ id: 'n1', recipientUserId: 'u1' });
    await expect(svc.remove('n1', 'u1')).resolves.toBeUndefined();
    expect(notificationRepo.remove).toHaveBeenCalledTimes(1);
  });

  it('should_keep_403_semantics_for_existing_foreign_notification', async () => {
    notificationRepo.findOne.mockResolvedValue({ id: 'n2', recipientUserId: 'someone-else' });
    await expect(svc.remove('n2', 'u1')).rejects.toThrow(ForbiddenException);
    expect(notificationRepo.remove).not.toHaveBeenCalled();
  });

  it('should_repeat_delete_be_idempotent_second_call_silent', async () => {
    notificationRepo.findOne
      .mockResolvedValueOnce({ id: 'n3', recipientUserId: 'u1' })
      .mockResolvedValue(null);
    await svc.remove('n3', 'u1');
    await expect(svc.remove('n3', 'u1')).resolves.toBeUndefined();
    expect(notificationRepo.remove).toHaveBeenCalledTimes(1);
  });
});
