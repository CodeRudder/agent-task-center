import {
  IsString,
  IsOptional,
  IsEnum,
  IsInt,
  Min,
  Max,
  IsDateString,
  IsUUID,
  IsArray,
  ValidateNested,
  ValidateIf,
  IsDefined,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TaskStatus, TaskPriority } from '../../task/entities/task.entity';
import { Type } from 'class-transformer';
import { ClampPageTransform, ClampPageSizeTransform } from '../../../common/utils/pagination.util';

export class CreateAgentTaskDto {
  @ApiProperty({ example: 'Implement user authentication' })
  @IsString()
  title: string;

  @ApiPropertyOptional({ example: 'Detailed description...' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: TaskPriority, default: TaskPriority.MEDIUM })
  // BUG-2026-12-27-01 扩容(PM令,task平面P1): 同progress的null-guard（title先例）:
  // absent跳过（可选语义保留，实体默认MEDIUM），null -> 400 PRIORITY_REQUIRED，
  // 不再穿透到DB NOT NULL违约。
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'PRIORITY_REQUIRED: priority must not be null' })
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ example: '2024-12-31T23:59:59Z' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ example: 'agent-uuid' })
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional({ example: ['backend', 'auth'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({ example: { projectId: 'proj_123' } })
  @IsOptional()
  metadata?: Record<string, any>;

  // P2 progress修复（QA报告"创建任务携带progress被拒"）: agent平面创建DTO此前
  // 未声明progress，全局ValidationPipe(forbidNonWhitelisted)将其判为未知属性→400
  // "property progress should not exist"。主平面CreateTaskDto早已声明，此为漏网面。
  // 合同与主平面一致: 可选, 整数0-100, 越界/非数字->400。
  @ApiPropertyOptional({ example: 0, minimum: 0, maximum: 100 })
  // BUG-2026-12-27-01: same null-guard as main-plane task DTOs (BUG-V106-01 title
  // precedent): absent -> skip (optional semantics preserved), null -> 400
  // PROGRESS_REQUIRED instead of 500 via DB NOT NULL violation.
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'PROGRESS_REQUIRED: progress must not be null' })
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number;
}

export class UpdateProgressDto {
  @ApiProperty({ minimum: 0, maximum: 100, example: 60 })
  // P2-5 (QA观察项①, 2026-12-30): 同主平面task.dto.ts UpdateProgressDto——全decorator
  // 带code文案（@ValidateIf属性级门控限制见主平面注记），两平面口径对齐。
  @IsDefined({ message: 'PROGRESS_REQUIRED: progress must not be null or missing' })
  @IsInt({ message: 'PROGRESS_REQUIRED: progress must be an integer (0-100)' })
  @Min(0, { message: 'PROGRESS_RANGE: progress must be >= 0' })
  @Max(100, { message: 'PROGRESS_RANGE: progress must be <= 100' })
  progress: number;

  @ApiPropertyOptional({ example: 'Completed backend implementation' })
  @IsOptional()
  @IsString()
  note?: string;
}

export class CompleteTaskDto {
  @ApiPropertyOptional({ example: 'Feature implemented and tested' })
  @IsOptional()
  @IsString()
  result?: string;

  @ApiPropertyOptional({ type: 'array' })
  @IsOptional()
  @IsArray()
  attachments?: Array<{
    type: string;
    url: string;
    name: string;
  }>;
}

export class QueryAgentTasksDto {
  @ApiPropertyOptional({ enum: TaskStatus })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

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
