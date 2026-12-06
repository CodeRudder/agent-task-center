import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ForbiddenException } from '@nestjs/common';
import { In } from 'typeorm';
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
  let notificationRepo: {
    findOne: jest.Mock;
    remove: jest.Mock;
    find: jest.Mock;
    delete: jest.Mock;
  };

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
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn(async () => ({ affected: 0 })),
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


/**
 * BUG-2026-12-06-01(P1)回归锁（QA矩阵实证22P02: uuid数组误绑单参数→批删500）:
 * In()谓词修复 + 归属过滤（delete加recipientUserId列过滤，markAsRead同族同修）
 */
describe('NotificationService.removeMany In() binding (BUG-2026-12-06-01 regression lock)', () => {
  let svc: NotificationService;
  let notificationRepo: any;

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

  const UUID = (n: number) => 'aaaaaaaa-0000-0000-0000-' + String(n).padStart(12, '0');

  beforeEach(async () => {
    jest.clearAllMocks();
    notificationRepo = {
      findOne: jest.fn(),
      remove: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn(async () => ({ affected: 2 })),
      update: jest.fn(async () => ({ affected: 1 })),
    };
    svc = (await buildModule()).get(NotificationService);
  });

  it('should_bind_batch_ids_via_in_predicate_when_deleting_many', async () => {
    await svc.removeMany([UUID(1), UUID(2)], 'u1');
    expect(notificationRepo.find).toHaveBeenCalledWith({ where: { id: In([UUID(1), UUID(2)]) } });
    expect(notificationRepo.delete).toHaveBeenCalledWith({
      id: In([UUID(1), UUID(2)]),
      recipientUserId: 'u1',
    });
  });

  it('should_return_affected_count_on_batch_delete_ac_d2', async () => {
    const result = await svc.removeMany([UUID(1), UUID(2)], 'u1');
    expect(result).toEqual({ count: 2 });
  });

  it('should_throw_403_listing_only_existing_foreign_ids_on_batch_delete', async () => {
    notificationRepo.find.mockResolvedValue([
      { id: UUID(1), recipientUserId: 'u1' },
      { id: UUID(2), recipientUserId: 'other' },
    ]);
    await expect(svc.removeMany([UUID(1), UUID(2), UUID(9)], 'u1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(notificationRepo.delete).not.toHaveBeenCalled();
  });

  it('should_delete_zero_rows_when_none_of_the_ids_exist', async () => {
    notificationRepo.delete.mockResolvedValueOnce({ affected: 0 });
    const result = await svc.removeMany([UUID(9)], 'u1');
    expect(result).toEqual({ count: 0 });
    expect(notificationRepo.delete).toHaveBeenCalledWith({
      id: In([UUID(9)]),
      recipientUserId: 'u1',
    });
  });

  it('should_bind_mark_as_read_batch_via_in_predicate_same_root_pattern', async () => {
    await svc.markAsRead([UUID(3), UUID(4)], 'u1');
    expect(notificationRepo.find).toHaveBeenCalledWith({ where: { id: In([UUID(3), UUID(4)]) } });
    expect(notificationRepo.update).toHaveBeenCalledWith(
      { id: In([UUID(3), UUID(4)]), isRead: false, recipientUserId: 'u1' },
      { isRead: true, readAt: expect.any(Date) },
    );
  });

  it('should_throw_403_on_mark_as_read_foreign_ids', async () => {
    notificationRepo.find.mockResolvedValue([{ id: UUID(5), recipientUserId: 'other' }]);
    await expect(svc.markAsRead([UUID(5)], 'u1')).rejects.toThrow(ForbiddenException);
    expect(notificationRepo.update).not.toHaveBeenCalled();
  });
});
