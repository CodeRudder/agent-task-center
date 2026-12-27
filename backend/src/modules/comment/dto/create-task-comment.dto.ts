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
    example: ['claw2-qa', 'dev1'],
    // BUG卡2026-12-27-0840（mentions契约矛盾消除·DTO对齐service/FE）：
    // FE契约=mentions传username数组；service.create统一经userRepository(username→users.id域)解析，
    // 查无→400 UNKNOWN_MENTION。原@IsUUID('4')与该契约矛盾（username→DTO 400 / UUID→UNKNOWN_MENTION两态皆死）。
    // 上限100=TEST库users.username实列宽度（character varying(100)，information_schema已核；
    // 迁移链基线无长度声明、DB实值为准——design v14-b1·§二对版修正：255→100）。
    description: '被@的用户username列表（FE契约；任一条目不存在→400 UNKNOWN_MENTION: <首名>，整条拒绝）',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(100, { each: true, message: 'mentions条目不得超过100字符（对齐users.username列宽）' })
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
