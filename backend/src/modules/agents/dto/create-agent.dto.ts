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
import { ApiPropertyOptional } from '@nestjs/swagger';
import { AgentType } from '../entities/agent.entity';

export class CreateAgentDto {
  @IsString()
  @MaxLength(100)
  name: string;

  @IsEnum(AgentType)
  type: AgentType;

  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'MAX_CONCURRENT_TASKS_REQUIRED: maxConcurrentTasks must not be null (NOT NULL column)' })
  @IsNumber()
  @Min(1)
  @Max(10)
  maxConcurrentTasks?: number;

  /** Dev2契约(V5 Sprint2 P2, Architect裁定): 签发有效期仅允许离散档{7,30,90}
   *  (前端单选对齐); undefined=默认365d档。create不返回明文Token(显式签发链路)。 */
  @IsOptional()
  @IsIn([7, 30, 90])
  expiresInDays?: number;
}
