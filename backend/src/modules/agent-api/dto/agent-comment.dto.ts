import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

export class MentionDto {
  @ApiProperty({ example: 'claw2-qa' })
  @IsString()
  userId: string;

  @ApiPropertyOptional({ example: { start: 0, end: 10 } })
  @IsOptional()
  position?: {
    start: number;
    end: number;
  };
}

export class CreateAgentCommentDto {
  @ApiProperty({ example: 'Completed code implementation, please review' })
  @IsString()
  @IsNotEmpty()
  content: string;

  @ApiPropertyOptional({ type: [MentionDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MentionDto)
  mentions?: MentionDto[];

  // BUG-08契约对齐: 与用户面 CreateCommentDto.notifyUsers 同形(@IsUUID('4',{each}))，
  // agent面允许指定额外通知对象；controller经spread透传进 CommentService.create。
  @ApiPropertyOptional({ type: [String], example: ['3fa85f64-5717-4562-b3fc-2c963f66afa6'] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  notifyUsers?: string[];
}

export class QueryAgentCommentsDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  pageSize?: number;
}
