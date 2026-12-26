import { IsString, IsBoolean, IsOptional, IsInt, IsUUID, ValidateIf, IsDefined } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateSubtaskDto {
  @ApiPropertyOptional({ description: '任务ID（从URL参数中获取）' })
  @IsUUID()
  @IsOptional()
  taskId?: string;

  @ApiProperty({ description: '子任务标题' })
  @IsString()
  title: string;

  @ApiPropertyOptional({ description: '子任务描述' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({ description: '排序顺序', default: 0 })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'SORT_ORDER_REQUIRED: sortOrder must not be null (NOT NULL column)' })
  @IsInt()
  sortOrder?: number;
}

export class UpdateSubtaskDto {
  @ApiPropertyOptional({ description: '子任务标题' })
  @ValidateIf((_, v) => v !== undefined)
  @IsDefined({ message: 'TITLE_REQUIRED: title must not be null' })
  @IsString()
  title?: string;

  @ApiPropertyOptional({ description: '子任务描述' })
  @IsString()
  @IsOptional()
  description?: string;

  @ApiPropertyOptional({ description: '排序顺序' })
  @ValidateIf((_, v) => v !== undefined)
  @IsDefined({ message: 'SORT_ORDER_REQUIRED: sortOrder must not be null' })
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional({ description: '是否完成' })
  @ValidateIf((_, v) => v !== undefined)
  @IsDefined({ message: 'COMPLETED_REQUIRED: completed must not be null' })
  @IsBoolean()
  completed?: boolean;
}

export class SubtaskResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  taskId: string;

  @ApiProperty()
  title: string;

  @ApiPropertyOptional()
  description?: string;

  @ApiProperty()
  sortOrder: number;

  @ApiProperty()
  completed: boolean;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
