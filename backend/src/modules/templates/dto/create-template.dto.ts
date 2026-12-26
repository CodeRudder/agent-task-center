import {
  IsString,
  IsOptional,
  IsEnum,
  IsBoolean,
  IsInt,
  IsArray,
  IsObject,
  Min,
  MaxLength,
  IsDefined,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TemplateCategory } from '../entities/task-template.entity';
import { TaskPriority } from '../../task/entities/task.entity';

export class CreateTemplateDto {
  @ApiProperty({ example: 'Bug Fix Template', maxLength: 255 })
  @IsString()
  @MaxLength(255)
  name: string;

  @ApiPropertyOptional({ example: 'Template for bug fix tasks' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: TemplateCategory, default: TemplateCategory.GENERAL })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'CATEGORY_REQUIRED: category must not be null (NOT NULL column)' })
  @IsEnum(TemplateCategory)
  category?: TemplateCategory;

  @ApiPropertyOptional({ enum: TaskPriority, default: TaskPriority.MEDIUM })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'DEFAULT_PRIORITY_REQUIRED: defaultPriority must not be null (NOT NULL column)' })
  @IsEnum(TaskPriority)
  defaultPriority?: TaskPriority;

  @ApiPropertyOptional({ example: 'Bug: {{description}}' })
  @IsOptional()
  @IsString()
  defaultTitle?: string;

  @ApiPropertyOptional({ example: 'Steps to reproduce:\n1. ...\n2. ...' })
  @IsOptional()
  @IsString()
  defaultDescription?: string;

  @ApiPropertyOptional({ example: { environment: 'production' } })
  @IsOptional()
  @IsObject()
  defaultMetadata?: Record<string, any>;

  @ApiPropertyOptional({ example: ['bug', 'urgent'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ example: 60, description: 'Estimated time in minutes' })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'ESTIMATED_MINUTES_REQUIRED: estimatedMinutes must not be null (NOT NULL column)' })
  @IsInt()
  @Min(0)
  estimatedMinutes?: number;

  // P2批3(执行卡建议项): 服务层原有 ??true 防护，DTO面一并收窄 —— 显式null由校验层400拒收
  @ApiPropertyOptional({ default: true })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'IS_ACTIVE_REQUIRED: isActive must not be null (NOT NULL column)' })
  @IsBoolean()
  isActive?: boolean;
}
