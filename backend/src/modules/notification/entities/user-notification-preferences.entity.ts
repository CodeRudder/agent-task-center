import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { TypePrefsDto, DndWindowDto } from '../dto/notification.dto';

/**
 * v1.0.13偏好存表（T1-2，管道不接=v1.0.14激活；dev1回执 2026-12-06 md5 c070f77d）
 *
 * 用户级通知偏好（每用户单行，user_id为主键）:
 * - type_prefs: 9值开关（与NotificationType枚举1:1，白名单见DTO）
 * - dnd: 免打扰窗口 {enabled, start HH:mm, end HH:mm, muteHighPriority}
 *
 * 口径（回执/终裁 2026-12-06）:
 * - GET无行时返回默认（typePrefs全true + dnd.enabled=false），首次PUT即upsert，零seed迁移
 * - v1.0.13仅存不接生成管道：FE过渡=列表层过滤该type（降级口径，标签「过渡」）
 * - 不挂users表（PII边界纪律，与user-summary投影注释口径一致）
 * - DDL只走迁移文件（BUG-V5-03/04教训）
 */
@Entity('user_notification_preferences')
export class UserNotificationPreferences {
  /** 用户域主键（一用户一行）；FK→users.id，级联删除 */
  @PrimaryColumn({ name: 'user_id', type: 'uuid' })
  userId: string;

  /** 9值类型开关，键集与NotificationType枚举1:1；PUT全量覆盖（9键白名单） */
  @Column({ name: 'type_prefs', type: 'jsonb' })
  typePrefs: TypePrefsDto;

  /** 免打扰窗口：{enabled, start HH:mm, end HH:mm, muteHighPriority}；start≠end（服务层校验） */
  @Column({ type: 'jsonb' })
  dnd: DndWindowDto;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt: Date;
}
