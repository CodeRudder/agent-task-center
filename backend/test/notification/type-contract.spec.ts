import { NotificationType } from '../../src/modules/notification/entities/notification.entity';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../../src/modules/notification/dto/notification.dto';
import {
  NOTIFICATION_TYPE_KEYS,
  HIGH_PRIORITY_TYPES,
  NOTIFICATION_TYPE_CONTRACT,
  assertEnumMatchesContract,
} from '../../src/modules/notification/notification-type.constants';

/**
 * v1.0.15锁⑦成对契约（ADR-017 v1.2§7，PM 05:20令）：canonical 9键+高优集合
 * FE侧配对测试逐字比对NOTIFICATION_TYPE_CONTRACT形状——两侧独立测试锁同一映射定义，
 * 任一侧漂移即红（SSE_PATH先例复用）。锁映射定义而非生产者存在性（§10前向兼容）。
 */
describe('notification type canonical contract (v1.0.15 lock-7 pairing)', () => {
  it('should_match_enum_1to1_with_canonical_9_keys', () => {
    expect(Object.values(NotificationType).sort()).toEqual([...NOTIFICATION_TYPE_KEYS].sort());
    expect(NOTIFICATION_TYPE_KEYS).toHaveLength(9);
    expect(() => assertEnumMatchesContract()).not.toThrow();
  });

  it('should_match_type_prefs_default_keys_1to1_with_canonical_keys', () => {
    // TypePrefsDto 9键白名单与canonical键集同源（jsonb schema前向兼容锚）
    // 运行时同源取DEFAULT常量（DTO类字段无初始化器不产生own property，反射不可靠）
    const defaultKeys = Object.keys(DEFAULT_NOTIFICATION_PREFERENCES.typePrefs);
    expect(defaultKeys.sort()).toEqual([...NOTIFICATION_TYPE_KEYS].sort());
    expect(defaultKeys).toHaveLength(9);
  });

  it('should_define_high_priority_as_exact_canonical_subset', () => {
    // ADR§7: 高优={@提及, 任务指派}——恰好2键且⊆9键
    expect(HIGH_PRIORITY_TYPES).toEqual(['comment_mention', 'task_assigned']);
    HIGH_PRIORITY_TYPES.forEach((t) => expect(NOTIFICATION_TYPE_KEYS).toContain(t));
  });

  it('should_expose_stable_contract_snapshot_for_fe_pairing', () => {
    // FE侧配对物快照——此断言变更=映射定义变更=须PM特批+FE同步重锚（version递增）
    expect(NOTIFICATION_TYPE_CONTRACT).toEqual({
      version: 1,
      keys: [
        'task_created',
        'task_assigned',
        'task_completed',
        'task_updated',
        'system_message',
        'agent_message',
        'comment_added',
        'comment_mention',
        'comment_reply',
      ],
      highPriority: ['comment_mention', 'task_assigned'],
    });
  });
});
