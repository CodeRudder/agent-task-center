import { NotificationType } from "./entities/notification.entity";

/**
 * v1.0.15管道批（ADR-017 v1.2§7，PM 05:20令③次重述达dev1）：通知type canonical定义
 *
 * FE/BE成对契约测试唯一真源（SSE_PATH先例复用）：
 * - FE侧契约测试逐字比对 NOTIFICATION_TYPE_CONTRACT 快照形状（keys顺序+highPriority子集）
 * - 本文件变更=契约变更，须PM特批（ADR会前决策体零编辑纪律的repo侧对应物）
 *
 * 锁映射定义而非生产者存在性（§10前向兼容）：task系键暂无生产者，键集schema不变。
 * 高优豁免仅作用DND（FE角标冻结突破），不豁免type开关——开关关闭即该type全不生成（§7显式声明/锁⑧）。
 */
export const NOTIFICATION_TYPE_KEYS = [
  "task_created",
  "task_assigned",
  "task_completed",
  "task_updated",
  "system_message",
  "agent_message",
  "comment_added",
  "comment_mention",
  "comment_reply",
] as const;

export type NotificationTypeKey = (typeof NOTIFICATION_TYPE_KEYS)[number];

/** ADR§7 canonical高优集合={@提及, 任务指派}；否决payload加priority（避免双真源，契约3键纯净） */
export const HIGH_PRIORITY_TYPES: readonly NotificationTypeKey[] = [
  "comment_mention",
  "task_assigned",
];

/** FE配对物：canonical契约快照（version递增=映射定义变更，FE侧须同步重锚） */
export const NOTIFICATION_TYPE_CONTRACT = {
  version: 1,
  keys: NOTIFICATION_TYPE_KEYS,
  highPriority: HIGH_PRIORITY_TYPES,
} as const;

/** 枚举↔canonical键集同源校验（编译期不可达的运行时防线，契约测试用） */
export function assertEnumMatchesContract(): void {
  const enumKeys = Object.values(NotificationType) as NotificationTypeKey[];
  const missing = enumKeys.filter((k) => !NOTIFICATION_TYPE_KEYS.includes(k));
  const extra = NOTIFICATION_TYPE_KEYS.filter((k) => !enumKeys.includes(k));
  if (missing.length || extra.length) {
    throw new Error(
      `NotificationType enum drifted from canonical contract: missing=[${missing}] extra=[${extra}]`,
    );
  }
}
