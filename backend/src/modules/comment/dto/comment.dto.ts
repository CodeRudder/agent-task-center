import { IsString, IsUUID, IsNotEmpty, IsOptional, IsArray, MaxLength, ArrayMaxSize } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateCommentDto {
  @ApiProperty({ example: 'task-uuid-123', description: '任务ID' })
  @IsUUID()
  @IsNotEmpty()
  taskId: string;

  @ApiProperty({ example: 'This task needs more details', minLength: 1, maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000, { message: '评论内容最多2000个字符' })
  content: string;

  @ApiPropertyOptional({ example: 'parent-comment-uuid-123', description: '父评论ID（支持评论回复）' })
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional({ 
    example: ['alice', 'bob'], 
    description: '被@的用户username列表（v1.0.14 P1单一解析点契约：FE传username，服务层统一解析至users.id域）',
    type: [String]
  })
  @IsOptional()
  @IsArray()
  // v1.0.17 hotfix（PM代位）：mentions=username数组——原IsUUID校验与P1契约错配，
  // FE e9bf4cf提交username在DTO层即400（must be a UUID），service层解析永远不可达。
  // username格式约束交由服务层解析（查无→400 UNKNOWN_MENTION），DTO层仅保IsString。
  // @ArrayMaxSize(20)：architect批准案防滥用上限（与选择器现实规模匹配）
  @IsString({ each: true })
  @ArrayMaxSize(20)
  mentions?: string[];

  @ApiPropertyOptional({ 
    example: ['user-uuid-1', 'user-uuid-2'], 
    description: '需要通知的用户ID列表',
    type: [String]
  })
  @IsOptional()
  @IsArray()
  @IsUUID('loose', { each: true })
  notifyUsers?: string[];
}

export class UpdateCommentDto {
  @ApiPropertyOptional({ example: 'Updated comment content', minLength: 1, maxLength: 2000 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000, { message: '评论内容最多2000个字符' })
  content: string;
}
