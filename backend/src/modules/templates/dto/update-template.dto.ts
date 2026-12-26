import { ApiPropertyOptional } from '@nestjs/swagger';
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
import { TemplateCategory } from '../entities/task-template.entity';
import { TaskPriority } from '../../task/entities/task.entity';

/**
 * BUG-2026-12-27-01同族修复（P2批2·审计#5）: UpdateTemplateDto 曾为
 * PartialType(CreateTemplateDto) —— PartialType 给全部字段叠 @IsOptional()，
 * 显式 null 跳过校验直通 Object.assign → task_templates 的 name/category/
 * default_priority/estimated_minutes/is_active（NOT NULL列）→ PG 23502 → 500。
 * 显式类化：NOT NULL列字段照 BUG-V106-01 title 先例 @ValidateIf+@IsDefined
 * 显式拒null（undefined 缺省仍放行），nullable列（description/tags/default_*
 * jsonb/text）保留 @IsOptional。
 */
export class UpdateTemplateDto {
  @ApiPropertyOptional({ example: 'Bug Fix Template', maxLength: 255 })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'NAME_REQUIRED: name must not be null (NOT NULL column)' })
  @IsString()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ example: 'Template for bug fix tasks' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: TemplateCategory })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'CATEGORY_REQUIRED: category must not be null (NOT NULL column)' })
  @IsEnum(TemplateCategory)
  category?: TemplateCategory;

  @ApiPropertyOptional({ enum: TaskPriority })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'DEFAULT_PRIORITY_REQUIRED: defaultPriority must not be null (NOT NULL column)' })
  @IsEnum(TaskPriority)
  defaultPriority?: TaskPriority;

  @ApiPropertyOptional({ example: 'Bug: {{description}}' })
  @IsOptional()
  @IsString()
  defaultTitle?: string;

  @ApiPropertyOptional({ example: 'Steps to reproduce:\n1. ...' })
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

  @ApiPropertyOptional({ example: true })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'IS_ACTIVE_REQUIRED: isActive must not be null (NOT NULL column)' })
  @IsBoolean()
  isActive?: boolean;
}
