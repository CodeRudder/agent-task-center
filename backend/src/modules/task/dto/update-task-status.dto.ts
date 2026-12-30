import { Type } from 'class-transformer';
import { ClampPageTransform, ClampPageSizeTransform } from '../../../common/utils/pagination.util';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, Min } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { TaskStatus } from "../entities/task.entity";

export class UpdateTaskStatusDto {
  @ApiProperty({
    minimum: 1,
    description: "乐观锁版本号（缺失=400 VERSION_MISSING，冲突=409 VERSION_CONFLICT §3.2/§3.3）",
  })
  @IsInt({ message: "VERSION_MISSING: expectedVersion (int >= 1) is required for status transitions (§3.2)" })
  @Min(1, { message: "VERSION_MISSING: expectedVersion must be >= 1 (§3.2)" })
  expectedVersion: number;

  @ApiProperty({
    description: "新状态",
    enum: TaskStatus,
    example: TaskStatus.IN_PROGRESS,
  })
  @IsEnum(TaskStatus)
  status: TaskStatus;

  @ApiPropertyOptional({
    description: "变更原因（某些状态流转必填）",
    example: "开始处理该任务",
  })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class GetStatusHistoriesQuery {
  @ApiPropertyOptional({
    description: "页码",
    example: 1,
    default: 1,
  })
  // v1.0.21 C2: page<1钳1; 非整数→400
  @IsOptional()
  @Type(() => Number)
  @ClampPageTransform()
  @IsInt()
  page?: number;

  @ApiPropertyOptional({
    description: "每页数量",
    example: 20,
    default: 20,
  })
  // v1.0.21 C2: limit>100钳100; <1/非整数→400
  @IsOptional()
  @Type(() => Number)
  @ClampPageSizeTransform()
  @IsInt()
  @Min(1)
  limit?: number;
}

export interface StatusHistoryItem {
  id: string;
  oldStatus: TaskStatus;
  newStatus: TaskStatus;
  changedBy: string | null;
  changedByType: "user" | "agent";
  reason?: string | null;
  changedAt: string;
  changerName?: string | null;
  changerId?: string | null;
}

export interface StatusHistoriesResponse {
  items: StatusHistoryItem[];
  total: number;
  page: number;
  limit: number;
}
