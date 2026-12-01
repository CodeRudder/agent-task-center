import {
  IsString,
  IsOptional,
  IsEnum,
  IsInt,
  Min,
  Max,
  IsDateString,
  IsUUID,
  Length,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Validate,
  ValidateIf,
  IsDefined,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
} from 'class-validator';
import { TaskStatus, TaskPriority } from '../entities/task.entity';

/** §4.4 Defect B: any presence of `status` in PATCH /tasks/:id is a contract violation */
@ValidatorConstraint({ name: 'statusImmutableHere', async: false })
export class StatusImmutableHereConstraint implements ValidatorConstraintInterface {
  validate(): boolean {
    return false; // presence itself is the violation, value is irrelevant
  }

  defaultMessage(args?: ValidationArguments): string {
    return 'TASK_STATUS_IMMUTABLE_HERE: status cannot be changed via PATCH /tasks/:id — use PATCH /tasks/:id/status (§4.4)';
  }
}

export class CreateTaskDto {
  @ApiProperty({ example: 'Implement user authentication', minLength: 1, maxLength: 100 })
  @IsString()
  @Length(1, 100, { message: 'Title must be between 1 and 100 characters' })
  title: string;

  @ApiPropertyOptional({ example: 'Detailed description...', maxLength: 2000 })
  @IsOptional()
  @IsString()
  @Length(0, 2000, { message: 'Description must be between 0 and 2000 characters' })
  description?: string;

  @ApiPropertyOptional({ enum: TaskStatus, default: TaskStatus.TODO })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority, default: TaskPriority.MEDIUM })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ example: '2024-12-31T23:59:59Z' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ example: 'uuid-assignee' })
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional({ example: 'uuid-parent-task' })
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 100, default: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number;
}

export class UpdateTaskDto {
  @ApiProperty({ minimum: 1, description: '乐观锁版本号（GET /tasks/:id 返回的version，缺失=400 VERSION_MISSING，并发冲突=409）' })
  @IsInt({ message: 'VERSION_MISSING: expectedVersion (int >= 1) is required for optimistic locking (§3.2)' })
  @Min(1, { message: 'VERSION_MISSING: expectedVersion must be >= 1 (§3.2)' })
  expectedVersion: number;

  @ApiPropertyOptional({ minLength: 1, maxLength: 100 })
  // BUG-V106-01: @IsOptional() skips ALL validators for null — a present-but-null
  // title passed validation, hit the DB NOT NULL constraint and surfaced as a 500
  // with raw SQL detail. Gate on presence instead: undefined (absent) skips,
  // null is rejected explicitly. (§2.3: null only clears nullable columns like
  // description; title is NOT nullable.)
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'TITLE_REQUIRED: title must not be null' })
  @IsString()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Length(1, 100, { message: 'Title must be between 1 and 100 characters (blank/whitespace-only rejected)' })
  title?: string;

  @ApiPropertyOptional({ maxLength: 2000, nullable: true })
  @IsOptional()
  @IsString()
  @Length(0, 2000, { message: 'Description must be at most 2000 characters' })
  description?: string;

  @ApiPropertyOptional({
      enum: TaskStatus,
      description: 'DEPRECATED (§4.4 Defect B): status changes MUST go through PATCH /tasks/:id/status. Any presence here -> 400 TASK_STATUS_IMMUTABLE_HERE',
      deprecated: true,
    })
  @ValidateIf((_, value) => value !== undefined)
  @Validate(StatusImmutableHereConstraint)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  progress?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assigneeId?: string;
}

export class UpdateProgressDto {
  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsInt()
  @Min(0)
  @Max(100)
  progress: number;
}

export class QueryTaskDto {
  @ApiPropertyOptional({
      enum: TaskStatus,
      description: 'DEPRECATED (§4.4 Defect B): status changes MUST go through PATCH /tasks/:id/status. Any presence here -> 400 TASK_STATUS_IMMUTABLE_HERE',
      deprecated: true,
    })
  @ValidateIf((_, value) => value !== undefined)
  @Validate(StatusImmutableHereConstraint)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class UpdateTaskStatusDto {
  @ApiProperty({ enum: TaskStatus })
  @IsEnum(TaskStatus)
  status: TaskStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;
}

export class GetStatusHistoriesQuery {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}
