import {
  IsString,
  IsEnum,
  IsOptional,
  IsNumber,
  IsInt,
  MaxLength,
  Min,
  Max,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { AgentType } from '../entities/agent.entity';

export class CreateAgentDto {
  @IsString()
  @MaxLength(100)
  name: string;

  @IsEnum(AgentType)
  type: AgentType;

  @IsNumber()
  @Min(1)
  @Max(10)
  @IsOptional()
  maxConcurrentTasks?: number;

  /** Dev2契约(V5 Sprint2 P2): 签发策略字段。create不返回明文Token(显式签发链路),
   *  此值作为后续 POST /agents/:id/api-token/regenerate 的默认有效期输入。 */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  expiresInDays?: number;
}
