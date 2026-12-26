import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsEnum,
  IsOptional,
  IsNumber,
  IsIn,
  MaxLength,
  Min,
  Max,
  IsDefined,
  ValidateIf,
} from 'class-validator';
import { AgentType, AgentStatus } from '../entities/agent.entity';

/**
 * BUG-2026-12-27-01同族修复（P2批2·审计#7）: UpdateAgentDto 曾为
 * PartialType(CreateAgentDto)+status —— PartialType 给全部字段叠 @IsOptional()，
 * 显式 null 跳过校验直通 Object.assign → agents 的 name/type/max_concurrent_tasks/
 * status（NOT NULL列）→ PG 23502 → 500。显式类化：NOT NULL列字段照 BUG-V106-01
 * title 先例 @ValidateIf+@IsDefined 显式拒null（undefined 缺省仍放行）。
 * expiresInDays 非DB列（创建期签发参数，Update面无实际效果），保留 @IsOptional。
 */
export class UpdateAgentDto {
  @ApiPropertyOptional({ example: 'claw2-dev1', maxLength: 100 })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'NAME_REQUIRED: name must not be null (NOT NULL column)' })
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: AgentType })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'TYPE_REQUIRED: type must not be null (NOT NULL column)' })
  @IsEnum(AgentType)
  type?: AgentType;

  @ApiPropertyOptional({ example: 5, minimum: 1, maximum: 10 })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'MAX_CONCURRENT_TASKS_REQUIRED: maxConcurrentTasks must not be null (NOT NULL column)' })
  @IsNumber()
  @Min(1)
  @Max(10)
  maxConcurrentTasks?: number;

  /** Dev2契约(V5 Sprint2 P2): 签发有效期仅允许离散档{7,30,90}；Update面非DB列保留可选语义 */
  @ApiPropertyOptional({ enum: [7, 30, 90] })
  @IsOptional()
  @IsIn([7, 30, 90])
  expiresInDays?: number;

  @ApiPropertyOptional({ enum: AgentStatus })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'STATUS_REQUIRED: status must not be null (NOT NULL column)' })
  @IsEnum(AgentStatus)
  status?: AgentStatus;
}
