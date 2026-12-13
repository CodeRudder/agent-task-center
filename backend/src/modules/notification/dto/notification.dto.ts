import { Type } from 'class-transformer';
import { ClampPageTransform, ClampPageSizeTransform } from '../../../common/utils/pagination.util';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsUUID,
  IsEnum,
  MaxLength,
  IsBoolean,
  IsDefined,
  ValidateNested,
  Matches,
  IsArray,
  IsInt,
  Min,
} from 'class-validator';

export enum NotificationType {
  TASK_CREATED = 'task_created',
  TASK_ASSIGNED = 'task_assigned',
  TASK_COMPLETED = 'task_completed',
  TASK_UPDATED = 'task_updated',
  SYSTEM_MESSAGE = 'system_message',
  AGENT_MESSAGE = 'agent_message',
  COMMENT_ADDED = 'comment_added',
}

export enum NotificationStatus {
  ALL = 'all',
  READ = 'read',
  UNREAD = 'unread',
}

export class CreateNotificationDto {
  @ApiProperty({ example: '88685f86-6f08-496b-a95f-2db11dced3e1' })
  @IsUUID()
  recipientId: string;

  @ApiPropertyOptional({ example: '88685f86-6f08-496b-a95f-2db11dced3e2' })
  @IsOptional()
  @IsUUID()
  senderId?: string;

  @ApiProperty({ enum: NotificationType, example: NotificationType.TASK_ASSIGNED })
  @IsEnum(NotificationType)
  type: NotificationType;

  @ApiProperty({ example: 'New task assigned to you', maxLength: 200 })
  @IsString()
  @MaxLength(200)
  title: string;

  @ApiPropertyOptional({ example: 'You have been assigned a new task...', maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  content?: string;

  @ApiPropertyOptional({ example: '88685f86-6f08-496b-a95f-2db11dced3e3' })
  @IsOptional()
  @IsUUID()
  relatedTaskId?: string;

  @ApiPropertyOptional({ example: '88685f86-6f08-496b-a95f-2db11dced3e4' })
  @IsOptional()
  @IsUUID()
  relatedCommentId?: string;
}

export class QueryNotificationDto {
  @ApiPropertyOptional({ enum: NotificationStatus, default: NotificationStatus.ALL })
  @IsOptional()
  @IsEnum(NotificationStatus)
  status?: NotificationStatus;

  @ApiPropertyOptional({ enum: NotificationType })
  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;

  // v1.0.21 C2/C4: 补守卫（原裸@Type无Int/Min/Max=无界take缺口NPF-PG-5）——非整数→400, <1钳1
  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @ClampPageTransform()
  @IsInt()
  page?: number = 1;

  // v1.0.21 C1/C2: 默认20（原service层10）; >100钳100; <1/非整数→400（原不设防）
  @ApiPropertyOptional({ example: 20, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @ClampPageSizeTransform()
  @IsInt()
  @Min(1)
  pageSize?: number = 20;
}

export class UpdateNotificationDto {
  @ApiPropertyOptional({ example: 'Updated notification title' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ example: 'Updated content...' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  content?: string;
}

export class MarkAsReadDto {
  @ApiProperty({ example: ['uuid1', 'uuid2'] })
  @IsArray() // DTO-H加固(v1.0.19终裁项): 防非数组载荷经each语义整体放行(NR-C5实证缺口)
  @IsUUID('loose', { each: true })
  notificationIds: string[];
}

export class PushNotificationDto {
  @ApiProperty({ example: '88685f86-6f08-496b-a95f-2db11dced3e1' })
  @IsUUID()
  recipientId: string;

  @ApiProperty({ enum: NotificationType })
  @IsEnum(NotificationType)
  type: NotificationType;

  @ApiProperty({ example: 'Task updated' })
  @IsString()
  @MaxLength(200)
  title: string;

  @ApiPropertyOptional({ example: 'Task status changed...' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  content?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  relatedTaskId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  relatedCommentId?: string;
}

// ===== v1.0.13 偏好契约（设计稿§1.2采纳；dev1回执 md5 c070f77d，终裁2026-12-06）=====
// 全量对象PUT（无PATCH分字段）；校验细化5条见回执：HH:mm严格、start≠end（服务层）、
// 9键白名单（全局forbidNonWhitelisted兜底）、dnd.start/end必填、muteHighPriority默认false。

/** 免打扰窗口（HH:mm；允许跨午夜区间如22:00→07:00；start≠end由服务层校验→400） */
export class DndWindowDto {
  @ApiProperty({ example: false })
  @IsBoolean()
  enabled: boolean;

  @ApiProperty({ example: '22:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'dnd.start must be HH:mm (00:00-23:59)',
  })
  start: string;

  @ApiProperty({ example: '07:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'dnd.end must be HH:mm (00:00-23:59)',
  })
  end: string;

  @ApiProperty({
    example: false,
    description: 'true=高优通知也冻结（默认false=高优突破口径，AC-P5）',
  })
  @IsBoolean()
  muteHighPriority: boolean;
}

/** 9值类型开关；键集与NotificationType枚举(entity)1:1，全量覆盖语义=9键全必填 */
export class TypePrefsDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  task_created: boolean;

  @ApiProperty({ example: true })
  @IsBoolean()
  task_assigned: boolean;

  @ApiProperty({ example: true })
  @IsBoolean()
  task_completed: boolean;

  @ApiProperty({ example: true })
  @IsBoolean()
  task_updated: boolean;

  @ApiProperty({ example: true })
  @IsBoolean()
  comment_added: boolean;

  @ApiProperty({ example: true })
  @IsBoolean()
  comment_mention: boolean;

  @ApiProperty({ example: true })
  @IsBoolean()
  comment_reply: boolean;

  @ApiProperty({ example: true })
  @IsBoolean()
  agent_message: boolean;

  @ApiProperty({ example: true })
  @IsBoolean()
  system_message: boolean;
}

export class NotificationPreferencesDto {
  @ApiProperty({ type: TypePrefsDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => TypePrefsDto)
  typePrefs: TypePrefsDto;

  @ApiProperty({ type: DndWindowDto })
  @IsDefined()
  @ValidateNested()
  @Type(() => DndWindowDto)
  dnd: DndWindowDto;
}

/** GET无行时返回的默认偏好（typePrefs全true + dnd.enabled=false + 高优突破） */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferencesDto = {
  typePrefs: {
    task_created: true,
    task_assigned: true,
    task_completed: true,
    task_updated: true,
    comment_added: true,
    comment_mention: true,
    comment_reply: true,
    agent_message: true,
    system_message: true,
  },
  dnd: {
    enabled: false,
    start: '22:00',
    end: '07:00',
    muteHighPriority: false,
  },
};
