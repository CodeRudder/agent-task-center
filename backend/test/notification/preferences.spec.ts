import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import { NotificationService } from '../../src/modules/notification/notification.service';
import { Notification } from '../../src/modules/notification/entities/notification.entity';
import { UserNotificationPreferences } from '../../src/modules/notification/entities/user-notification-preferences.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { Agent } from '../../src/modules/agents/entities/agent.entity';
import { NotificationStreamService } from '../../src/modules/notification/notification-stream.service';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../../src/modules/notification/dto/notification.dto';

/**
 * v1.0.13偏好存侧（T1-2；管道不接=v1.0.14激活；终裁2026-12-06）
 * 契约: GET/PUT /api/v1/notifications/preferences 全量对象（设计稿§1.2采纳）
 * - GET无行→默认（typePrefs全true+dnd.enabled=false），零seed
 * - PUT全量覆盖upsert（一用户一行）；start==end→400（AC-P4）
 * - 用户域隔离（user_id PK作用域）；9键白名单由全局ValidationPipe兜底（本spec为服务层）
 */
const fullPrefs = () => ({
  typePrefs: {
    task_created: true,
    task_assigned: false,
    task_completed: true,
    task_updated: true,
    comment_added: true,
    comment_mention: false,
    comment_reply: true,
    agent_message: true,
    system_message: true,
  },
  dnd: { enabled: true, start: '22:00', end: '07:00', muteHighPriority: false },
});

describe('NotificationService preferences store (v1.0.13 T1-2, store-only)', () => {
  let svc: NotificationService;
  let preferencesRepo: { findOne: jest.Mock; create: jest.Mock; save: jest.Mock };

  const buildModule = () =>
    Test.createTestingModule({
      providers: [
        NotificationService,
        { provide: getRepositoryToken(Notification), useValue: {} },
        { provide: getRepositoryToken(User), useValue: {} },
        { provide: getRepositoryToken(Agent), useValue: {} },
        { provide: getRepositoryToken(UserNotificationPreferences), useValue: preferencesRepo },
        NotificationStreamService,
      ],
    }).compile();

  beforeEach(async () => {
    jest.clearAllMocks();
    preferencesRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((payload) => ({ ...payload })),
      save: jest.fn(async (row) => row),
    };
    svc = (await buildModule()).get(NotificationService);
  });

  it('should_return_default_preferences_when_no_row_exists', async () => {
    const prefs = await svc.getPreferences('u1');
    expect(preferencesRepo.findOne).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(prefs).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(Object.keys(prefs.typePrefs)).toHaveLength(9);
    expect(Object.values(prefs.typePrefs).every(Boolean)).toBe(true);
    expect(prefs.dnd.enabled).toBe(false);
    expect(prefs.dnd.muteHighPriority).toBe(false);
  });

  it('should_return_stored_preferences_when_row_exists', async () => {
    const stored = fullPrefs();
    preferencesRepo.findOne.mockResolvedValue({ userId: 'u1', ...stored });
    const prefs = await svc.getPreferences('u1');
    expect(prefs).toEqual(stored);
    expect(prefs.typePrefs.task_assigned).toBe(false);
    expect(prefs.dnd.enabled).toBe(true);
  });

  it('should_upsert_insert_row_when_user_has_no_preferences_yet', async () => {
    preferencesRepo.save.mockImplementation(async (row) => row);
    const result = await svc.updatePreferences('u1', fullPrefs());
    expect(preferencesRepo.findOne).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(preferencesRepo.create).toHaveBeenCalledWith({ userId: 'u1' });
    expect(preferencesRepo.save).toHaveBeenCalledTimes(1);
    expect(result.typePrefs.task_assigned).toBe(false);
    expect(result.dnd.start).toBe('22:00');
    expect(result.dnd.end).toBe('07:00');
  });

  it('should_reuse_existing_row_on_repeated_put_full_overwrite', async () => {
    const existing = { userId: 'u1', typePrefs: { ...fullPrefs().typePrefs }, dnd: { ...fullPrefs().dnd } };
    preferencesRepo.findOne.mockResolvedValue(existing);
    const next = fullPrefs();
    next.dnd = { enabled: false, start: '23:00', end: '06:00', muteHighPriority: true };

    const result = await svc.updatePreferences('u1', next);
    expect(preferencesRepo.create).not.toHaveBeenCalled();
    expect(existing.dnd).toEqual(next.dnd);
    expect(result.dnd.enabled).toBe(false);
    expect(result.dnd.muteHighPriority).toBe(true);
  });

  it('should_reject_400_when_dnd_start_equals_end_ac_p4', async () => {
    const bad = fullPrefs();
    bad.dnd = { enabled: true, start: '22:00', end: '22:00', muteHighPriority: false };
    await expect(svc.updatePreferences('u1', bad)).rejects.toThrow(BadRequestException);
    expect(preferencesRepo.save).not.toHaveBeenCalled();
  });

  it('should_allow_cross_midnight_window_2200_to_0700', async () => {
    const prefs = fullPrefs(); // start=22:00 end=07:00 跨午夜
    await expect(svc.updatePreferences('u1', prefs)).resolves.toBeDefined();
    expect(preferencesRepo.save).toHaveBeenCalledTimes(1);
  });

  it('should_scope_rows_by_userid_isolation_between_users', async () => {
    preferencesRepo.findOne.mockResolvedValue(null);
    await svc.updatePreferences('u1', fullPrefs());
    expect(preferencesRepo.create).toHaveBeenCalledWith({ userId: 'u1' });

    await svc.getPreferences('u2');
    expect(preferencesRepo.findOne).toHaveBeenLastCalledWith({ where: { userId: 'u2' } });
  });

  it('should_keep_full_nine_type_keyset_after_roundtrip_shape', async () => {
    preferencesRepo.save.mockImplementation(async (row) => row);
    const result = await svc.updatePreferences('u1', fullPrefs());
    expect(Object.keys(result.typePrefs).sort()).toEqual(
      [
        'agent_message', 'comment_added', 'comment_mention', 'comment_reply',
        'system_message', 'task_assigned', 'task_completed', 'task_created', 'task_updated',
      ].sort(),
    );
  });
});
