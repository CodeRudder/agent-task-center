import { IsString, IsNotEmpty, IsOptional, IsArray, IsUUID, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Thin DTO for the nested route POST /tasks/:id/comments (task.controller.ts).
 *
 * BUG-01/BUG-07 root cause fix: the route previously bound `@Body() dto: any`,
 * and a metatype of `any` makes the global ValidationPipe
 * (whitelist+forbidNonWhitelisted+transform) skip validation entirely:
 *   - `{}` / `{body:"x"}` passed through -> content=undefined -> 500 (BUG-01)
 *   - `{content:""}` passed with no @IsNotEmpty -> 201 empty comment persisted (BUG-07)
 *
 * taskId is intentionally NOT accepted from the body: it is injected from the
 * path param by the controller (`{...dto, taskId: id}`), so a body-supplied
 * taskId is rejected as non-whitelisted (no mass-assignment of the parent task).
 *
 * Validation contract mirrors CreateCommentDto (comment.dto.ts) minus taskId.
 */
export class CreateTaskCommentDto {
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
    example: ['user-uuid-1', 'user-uuid-2'],
    description: '被@的用户ID列表',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  mentions?: string[];

  @ApiPropertyOptional({
    example: ['user-uuid-1', 'user-uuid-2'],
    description: '需要通知的用户ID列表',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  notifyUsers?: string[];
}
