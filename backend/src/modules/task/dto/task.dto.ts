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
import { Transform, Type } from 'class-transformer';
import { ClampPageSizeTransform } from '../../../common/utils/pagination.util';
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
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @Length(1, 100, { message: 'Title must be between 1 and 100 characters (blank/whitespace-only rejected)' })
  title: string;

  @ApiPropertyOptional({ example: 'Detailed description...', maxLength: 2000 })
  @IsOptional()
  @IsString()
  @Length(0, 2000, { message: 'Description must be between 0 and 2000 characters' })
  description?: string;

  @ApiPropertyOptional({ enum: TaskStatus, default: TaskStatus.TODO })
  // BUG-2026-12-27-01 扩容(PM令,task平面P1): 同progress的null-guard（title先例）:
  // @IsOptional()对null跳过全部校验——present-but-null status穿透校验直达DB NOT NULL
  // enum列，500泄出。改为按存在性门控: undefined(缺省)跳过校验（可选语义保留，
  // 实体默认TODO），null显式拒绝为400 STATUS_REQUIRED。
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'STATUS_REQUIRED: status must not be null' })
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority, default: TaskPriority.MEDIUM })
  // BUG-2026-12-27-01 扩容(同上): absent跳过（可选语义保留，实体默认MEDIUM），
  // null -> 400 PRIORITY_REQUIRED，不再穿透到DB NOT NULL违约。
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'PRIORITY_REQUIRED: priority must not be null' })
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
  // BUG-2026-12-27-01: @IsOptional() skips ALL validators for null — a present-but-null
  // progress passed validation, reached the DB NOT NULL constraint and surfaced as a
  // 500 with raw SQL detail (PG 23502). Gate on presence instead: undefined (absent)
  // skips validation (optional semantics preserved, service defaults to 0), null is
  // rejected explicitly as 400 PROGRESS_REQUIRED. Mirrors BUG-V106-01 title precedent.
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'PROGRESS_REQUIRED: progress must not be null' })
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
  // BUG-2026-12-27-01 扩容: 同CreateTaskDto.priority的null-guard（progress/title先例）:
  // absent跳过（合法partial update语义保留），null -> 400 PRIORITY_REQUIRED。
  // （status不在此列: §4.4 presence本身即违约，由StatusImmutableHereConstraint拒绝。）
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'PRIORITY_REQUIRED: priority must not be null' })
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  // BUG-2026-12-27-01: same null-guard as CreateTaskDto above (BUG-V106-01 title
  // precedent): absent -> skip (legal partial update), null -> 400 PROGRESS_REQUIRED
  // instead of 500 via DB NOT NULL violation.
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'PROGRESS_REQUIRED: progress must not be null' })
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
  // P2-5 (QA观察项①, 2026-12-30): null/缺省此前落进通用校验数组（"progress must be
  // an integer number"等3条默认文案），无PROGRESS_REQUIRED口径。
  // 实现注记: @ValidateIf是属性级门控（连带@IsDefined一起跳过），无法只门控类型/范围
  // decorator，故采用全decorator带code文案方案——class-validator聚合所有失败项，
  // null时4条均为PROGRESS_REQUIRED/PROGRESS_RANGE口径，不再有裸默认文案。
  // 对齐CreateTaskDto/UpdateTaskDto的null-guard文案先例（BUG-2026-12-27-01家族）。
  @IsDefined({ message: 'PROGRESS_REQUIRED: progress must not be null or missing' })
  @IsInt({ message: 'PROGRESS_REQUIRED: progress must be an integer (0-100)' })
  @Min(0, { message: 'PROGRESS_RANGE: progress must be >= 0' })
  @Max(100, { message: 'PROGRESS_RANGE: progress must be <= 100' })
  progress: number;
}

/**
 * GET /tasks query params (BUG-V106-04/-05, v1.0.7 DTO化 — replaces 7 inline @Query).
 *
 * Caller-surface whitelist: frontend taskService.getTasks spreads
 * {...TaskFilters, ...TaskSorting, page, pageSize} — tags/parentId/sortBy/
 * sortOrder are accepted-and-ignored (previously legal, D-team red line: no new 400).
 * Strict 400 applies ONLY to consumed params:
 *   - page/pageSize: @Type(Number) + int + 1..100 (BUG-V106-05: -5 previously -> 500
 *     via skip/take; page=0 previously silently swallowed to 1 -> now 400, approved)
 *   - v1.0.21 C2+D-PG-2: pageSize>100→钳100（@Max拒绝废止）; 缺省pageSize=20（C1统一）
 *   - status/priority: enum (BUG-V106-04: priority was never bound before v1.0.7)
 *
 * NOTE: do NOT put the PATCH-immutability status constraint here — on GET,
 * status is a legitimate filter (PATCH guard lives on UpdateTaskDto, §4.4).
 */
export class QueryTaskDto {
  @ApiPropertyOptional({ enum: TaskStatus })
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  @ApiPropertyOptional({ enum: TaskPriority, description: 'v1.0.7 BUG-V106-04: filter now actually applied (was silently ignored)' })
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Cursor ISO timestamp — tasks updated after this' })
  @IsOptional()
  @IsString()
  since?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  // D-PG-2 (QA R1实测反转, PM裁决04:28): 类字段预填10曾遮蔽service默认20(C1死代码)——预填改20对齐C1;
  // C2钳制对齐(v1.0.21 changelog"pageSize>100→钳100, 原400拒绝"): @Max(100)→ClampPageSizeTransform,
  // 非整数/<1仍400（@IsInt/@Min守卫不变）; 显式传参客户端零影响。
  @ApiPropertyOptional({ minimum: 1, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @ClampPageSizeTransform()
  @IsInt()
  @Min(1)
  pageSize?: number = 20;

  // ---- accepted-and-ignored legacy surface (previously legal, must stay non-400) ----
  // TODO(frontend A2 cleanup, FE batch): remove these 4 passthrough fields once
  // taskService.getTasks stops sending tags/parentId/sortBy/sortOrder (dev2 F3).

  @ApiPropertyOptional({ description: 'TODO(A2 cleanup): V5.2 P0 subtask filter — accepted, currently ignored by findAll' })
  @IsOptional()
  @IsString()
  parentId?: string;

  @ApiPropertyOptional({ type: [String], description: 'TODO(A2 cleanup): accepted, currently ignored by findAll' })
  @IsOptional()
  tags?: string[];

  @ApiPropertyOptional({ description: 'TODO(A2 cleanup): accepted, ignored (findAll sorts createdAt DESC fixed)' })
  @IsOptional()
  @IsString()
  sortBy?: string;

  @ApiPropertyOptional({ description: 'TODO(A2 cleanup): accepted, ignored' })
  @IsOptional()
  @IsString()
  sortOrder?: string;
}

// C-1 (v1.0.9): 死副本UpdateTaskStatusDto/GetStatusHistoriesQuery已删除(24行) — 活正本在update-task-status.dto.ts, controller/spec均引活件; 证据卡backlog/2026-12-03-c1-deadcopy-evidence-card.md
