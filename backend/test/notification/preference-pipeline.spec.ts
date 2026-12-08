import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotificationService } from '../../src/modules/notification/notification.service';
import { Notification } from '../../src/modules/notification/entities/notification.entity';
import { UserNotificationPreferences } from '../../src/modules/notification/entities/user-notification-preferences.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { Agent } from '../../src/modules/agents/entities/agent.entity';
import { NotificationStreamService } from '../../src/modules/notification/notification-stream.service';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../../src/modules/notification/dto/notification.dto';

/**
 * v1.0.15管道批回归锁（ADR-017 v1.2 md5 3987b76b会签链；dev1 04:50接入方案e3460e6；
 * PM 04:45特批令开工；门禁v3链复用，R系基线=12-07 QA报告94381e0b口径）
 *
 * 六项（ADR§后果）：
 * ①开关false→create跳过+DB无行 ②无偏好行→默认放行 ③PUT直写缓存即时生效
 * ④Redis down→DB回源不阻塞 ⑤FE列表筛选与BE管道正交（修订§5版） ⑥通知风暴缓存命中
 */
const allTruePrefs = () => JSON.parse(JSON.stringify(DEFAULT_NOTIFICATION_PREFERENCES));

describe('NotificationService preference pipeline (v1.0.15 ADR-017 v1.2)', () => {
  let svc: NotificationService;
  let notificationRepo: { create: jest.Mock; save: jest.Mock };
  let preferencesRepo: { findOne: jest.Mock; create: jest.Mock; save: jest.Mock };
  let redis: { get: jest.Mock; setex: jest.Mock };
  let streamPublish: jest.Mock;

  const comment = (overrides: Record<string, unknown> = {}) => ({
    id: 'c1',
    taskId: 't1',
    authorId: 'author-1',
    content: 'hi',
    task: { id: 't1', title: 'T1', creatorId: 'creator-1' },
    ...overrides,
  });

  const buildModule = async () => {
    const module = await Test.createTestingModule({
      providers: [
        NotificationService,
        { provide: getRepositoryToken(Notification), useValue: notificationRepo },
        // v1.0.15合流(fa12286)：v1.0.14域断言先行——合法域recipient放行至shouldCreate
        { provide: getRepositoryToken(User), useValue: { findOne: jest.fn().mockResolvedValue({ id: 'u-1' }) } },
        { provide: getRepositoryToken(Agent), useValue: {} },
        { provide: getRepositoryToken(UserNotificationPreferences), useValue: preferencesRepo },
        { provide: NotificationStreamService, useValue: { publishToUser: streamPublish } },
      ],
    }).compile();
    return module.get(NotificationService);
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    notificationRepo = {
      create: jest.fn((payload) => ({ id: 'n1', ...payload })),
      save: jest.fn(async (x) => ({ id: 'n1', createdAt: new Date('2026-12-08T00:00:00Z'), ...x })),
    };
    preferencesRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((payload) => ({ ...payload })),
      save: jest.fn(async (row) => row),
    };
    redis = { get: jest.fn().mockResolvedValue(null), setex: jest.fn().mockResolvedValue('OK') };
    streamPublish = jest.fn();
    svc = await buildModule();
    (svc as unknown as { redis: unknown }).redis = redis;
  });

  it('should_skip_create_when_type_pref_disabled_and_write_no_row', async () => {
    // 锁①：开关false→persistAndPublish前置跳过：repo.save零调用，返回null
    preferencesRepo.findOne.mockResolvedValue({
      userId: 'creator-1',
      typePrefs: { ...allTruePrefs().typePrefs, comment_added: false },
      dnd: allTruePrefs().dnd,
    });
    const result = await svc.createCommentAddedNotification(comment());
    expect(result).toBeNull();
    expect(notificationRepo.save).not.toHaveBeenCalled();
    expect(streamPublish).not.toHaveBeenCalled();
  });

  it('should_create_by_default_when_no_preference_row_exists', async () => {
    // 锁②：无偏好行→默认全true放行（老用户零感知）
    const result = await svc.createCommentAddedNotification(comment());
    expect(result).not.toBeNull();
    expect(notificationRepo.save).toHaveBeenCalledTimes(1);
    expect(streamPublish).toHaveBeenCalledWith('creator-1', expect.objectContaining({ type: 'comment_added' }));
  });

  it('should_put_write_cache_and_hit_without_db_on_next_create', async () => {
    // 锁③：PUT直写→后续shouldCreate走缓存（preferencesRepo零查询）
    const store = new Map<string, string>();
    redis.get.mockImplementation(async (k: string) => store.get(k) ?? null);
    redis.setex.mockImplementation(async (k: string, _ttl: number, v: string) => {
      store.set(k, v);
      return 'OK';
    });
    await svc.updatePreferences('creator-1', {
      typePrefs: { ...allTruePrefs().typePrefs, comment_added: false },
      dnd: allTruePrefs().dnd,
    });
    expect(redis.setex).toHaveBeenCalledWith(
      'notif:prefs:creator-1',
      300,
      expect.stringContaining('"comment_added":false'),
    );
    preferencesRepo.findOne.mockClear();
    const result = await svc.createCommentAddedNotification(comment());
    expect(result).toBeNull();
    expect(preferencesRepo.findOne).not.toHaveBeenCalled();
    expect(notificationRepo.save).not.toHaveBeenCalled();
  });

  it('should_fallback_to_db_silently_when_redis_down', async () => {
    // 锁④：Redis down→静默回源DB，不阻塞生成
    redis.get.mockRejectedValue(new Error('REDIS_DOWN'));
    redis.setex.mockRejectedValue(new Error('REDIS_DOWN'));
    const result = await svc.createCommentAddedNotification(comment());
    expect(result).not.toBeNull();
    expect(notificationRepo.save).toHaveBeenCalledTimes(1);
    expect(preferencesRepo.findOne).toHaveBeenCalledWith({ where: { userId: 'creator-1' } });
  });

  it('should_treat_dirty_cache_as_miss_and_recover_from_db', async () => {
    // 锁④补：缓存脏数据→视同miss回源（不误杀通知）
    redis.get.mockResolvedValue('not-json{{{');
    const result = await svc.createCommentAddedNotification(comment());
    expect(result).not.toBeNull();
    expect(notificationRepo.save).toHaveBeenCalledTimes(1);
  });

  it('should_keep_fe_type_filter_orthogonal_to_pipeline_filter', async () => {
    // 锁⑤（修订§5版）：FE列表type筛选参数与BE生成过滤正交——
    // BE侧仅依据偏好行判定；FE筛选参数不进生成路径（该口径由本测试锁定服务层语义）
    preferencesRepo.findOne.mockResolvedValue({
      userId: 'creator-1',
      typePrefs: { ...allTruePrefs().typePrefs, comment_mention: false },
      dnd: allTruePrefs().dnd,
    });
    const mention = {
      ...comment(),
      task: { id: 't1', title: 'T1', creatorId: 'creator-1' },
    };
    const result = await svc.createCommentMentionNotification(mention, 'mentioned-1');
    // comment_mention关→提及通知跳过（收件人mentioned-1独立userId作用域）
    const result2 = await svc.createCommentAddedNotification(comment());
    // comment_added默认开→放行（两type互不影响=正交语义）
    expect(result).toBeNull();
    expect(result2).not.toBeNull();
    expect(notificationRepo.save).toHaveBeenCalledTimes(1);
  });

  it('should_hit_cache_once_for_storm_of_creates_same_user', async () => {
    // 锁⑥：通知风暴（同user批量create）→偏好DB查询仅1次，其余走缓存命中
    const row = {
      userId: 'creator-1',
      typePrefs: allTruePrefs().typePrefs,
      dnd: allTruePrefs().dnd,
    };
    preferencesRepo.findOne.mockResolvedValue(row);
    const cachedPayload = JSON.stringify({ typePrefs: row.typePrefs });
    redis.get.mockResolvedValueOnce(null); // 首次miss回源
    redis.get.mockResolvedValue(cachedPayload); // 其余命中
    for (let i = 0; i < 10; i++) {
      await svc.createCommentAddedNotification(comment({ id: `c${i}` }));
    }
    expect(preferencesRepo.findOne).toHaveBeenCalledTimes(1);
    expect(notificationRepo.save).toHaveBeenCalledTimes(10);
  });

  it('should_not_bypass_type_switch_for_high_priority_types', async () => {
    // 锁⑧（ADR v1.2八项口径）：高优type（@提及）开关关闭→同样不生成——高优豁免仅作用DND，不豁免type开关（§7显式声明）
    preferencesRepo.findOne.mockResolvedValue({
      userId: 'mentioned-1',
      typePrefs: { ...allTruePrefs().typePrefs, comment_mention: false },
      dnd: allTruePrefs().dnd,
    });
    const mention = { ...comment(), task: { id: 't1', title: 'T1', creatorId: 'creator-1' } };
    const result = await svc.createCommentMentionNotification(mention, 'mentioned-1');
    expect(result).toBeNull();
    expect(notificationRepo.save).not.toHaveBeenCalled();
    expect(streamPublish).not.toHaveBeenCalled();
  });

  it('should_skip_when_comment_chain_preconditions_missing_creator', async () => {
    // 评论链既有跳过语义保留：creatorId缺失→方法内守卫null（非偏好过滤路径）
    const result = await svc.createCommentAddedNotification({
      ...comment(),
      task: { id: 't1', title: 'T1', creatorId: null },
    });
    expect(result).toBeNull();
    expect(notificationRepo.save).not.toHaveBeenCalled();
  });
});
