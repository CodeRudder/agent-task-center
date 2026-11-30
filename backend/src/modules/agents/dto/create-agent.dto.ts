import {
  IsString,
  IsEnum,
  IsOptional,
  IsNumber,
  IsIn,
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

  /** Dev2契约(V5 Sprint2 P2, Architect裁定): 签发有效期仅允许离散档{7,30,90}
   *  (前端单选对齐); undefined=默认365d档。create不返回明文Token(显式签发链路)。 */
  @IsOptional()
  @IsIn([7, 30, 90])
  expiresInDays?: number;
}
