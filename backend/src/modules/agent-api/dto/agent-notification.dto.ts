import { Type, Transform } from 'class-transformer';
import { ClampPageTransform, ClampPageSizeTransform } from '../../../common/utils/pagination.util';
import {
  IsString,
  IsOptional,
  IsBoolean,
  IsEnum,
  IsInt,
  Min,
  Max,
  IsArray,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export enum NotificationType {
  MENTION = 'mention',
  ASSIGNMENT = 'assignment',
  COMPLETION = 'completion',
  COMMENT = 'comment',
}

export class QueryAgentNotificationsDto {
  @ApiPropertyOptional({ enum: NotificationType })
  @IsOptional()
  @IsEnum(NotificationType)
  type?: NotificationType;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  unreadOnly?: boolean;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @ClampPageTransform()
  @IsInt()
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @ClampPageSizeTransform()
  @IsInt()
  @Min(1)
  pageSize?: number;
}

export class MarkNotificationsReadDto {
  @ApiPropertyOptional({ type: [String], example: ['notif-uuid-1', 'notif-uuid-2'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  notificationIds?: string[];

  @ApiPropertyOptional({ default: false, description: 'Mark all notifications as read' })
  @IsOptional()
  @IsBoolean()
  markAll?: boolean;
}
