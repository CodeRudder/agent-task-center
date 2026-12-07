import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateAgentCommentDto } from '../../src/modules/agent-api/dto/agent-comment.dto';

/**
 * BUG-01/07 agent-plane lock (PM patch order 2026-12-08): POST /agent/tasks/:taskId/comments
 * routes through CreateAgentCommentDto. content previously lacked @IsNotEmpty, so an
 * empty-string body slipped past @IsString and persisted a blank comment (BUG-07 variant
 * on the agent plane). These tests pin the NOT-EMPTY contract on this surface so the
 * task-plane fix (ae5b916) can never diverge from the agent plane.
 */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  // MUST mirror src/main.ts — including the explicit pin.
  transformOptions: { enableImplicitConversion: false },
});

const transformBody = (payload: unknown) =>
  pipe.transform(payload, {
    type: 'body',
    metatype: CreateAgentCommentDto as never,
  });

describe('agent平面 CreateAgentCommentDto content NOT-EMPTY contract (POST /agent/tasks/:taskId/comments)', () => {
  it('should_reject_content_when_empty_string_on_agent_plane', async () => {
    await expect(transformBody({ content: '' })).rejects.toThrow(BadRequestException);
  });

  it('should_accept_content_when_valid_text_on_agent_plane', async () => {
    const dto = (await transformBody({ content: '正常评论内容' })) as CreateAgentCommentDto;
    expect(dto.content).toBe('正常评论内容');
  });
});
