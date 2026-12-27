import { IsString, IsUUID, IsNotEmpty, IsOptional, IsArray, MaxLength } from 'class-validator';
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
    example: ['claw2-qa', 'dev1'],
    description: '被@的用户username列表（FE契约；任一条目不存在→400 UNKNOWN_MENTION: <首名>，整条拒绝）',
    type: [String]
  })
  @IsOptional()
  @IsArray()
  // TD-2026-12-04-01: 放宽至any-version（seed用户a0000000-…非RFC4122 v4, 格式校验保留）
  // v1.4-B1: username契约对齐（UUID格式校验废止）
  // v1.4-B1收口：architect批·候PM追认（2026-12-27终裁：MaxLength=100纵深防御，>100字符DTO即拒400）
  // 面B与面A同构（design v14-b1·§二）：同service路径同根断裂——mentions改username域
  // （service统一经userRepository解析，查无→400 UNKNOWN_MENTION）；上限100=users.username实列宽。
  @IsString({ each: true })
  @MaxLength(100, { each: true, message: 'mentions条目不得超过100字符（对齐users.username列宽）' })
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
