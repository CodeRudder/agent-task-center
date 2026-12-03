import { IsString, IsOptional, IsArray, IsEnum, IsInt, Min, Max, IsObject } from 'class-validator';
import { Type } from 'class-transformer';
import { AgentType, AgentStatus } from '../entities/agent.entity';

export class CreateAgentDto {
  @IsString()
  name: string;

  @IsEnum(AgentType)
  type: AgentType;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  capabilities?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  maxConcurrentTasks?: number;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}

export class UpdateAgentDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  capabilities?: string[];

  @IsOptional()
  @IsEnum(AgentStatus)
  status?: AgentStatus;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  maxConcurrentTasks?: number;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any>;
}

// C-4 (v1.0.9): QueryAgentDto死副本已删(38行) — 正本=query-agent.dto.ts(def2, barrel导出); def1的capabilities/sortBy/order/pageSize均未在service实现, 按F4-2禁休眠参数纪律随副本一并消亡

export class AgentLoadDto {
  currentTasks: number;
  inProgressTasks: number;
  pendingTasks: number;
  loadPercentage: number;
  isOverloaded: boolean;
}

export class AgentStatisticsDto {
  totalTasks: number;
  completedTasks: number;
  successRate: number;
  avgCompletionTime: number;
}

export class AgentResponseDto {
  id: string;
  name: string;
  type: AgentType;
  description: string;
  capabilities: string[];
  status: AgentStatus;
  maxConcurrentTasks: number;
  load: AgentLoadDto;
  statistics: AgentStatisticsDto;
  lastActiveAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
