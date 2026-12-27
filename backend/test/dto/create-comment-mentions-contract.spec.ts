import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateCommentDto } from '../../src/modules/comment/dto/comment.dto';

/**
 * v1.4-B1（design v14-b1·§二/§四）：面B CreateCommentDto.mentions 契约对齐。
 * 面B（POST /comments·comment.controller直路由）与面A（POST /tasks/:id/comments嵌套路由）
 * 同构同根：DTO mentions从@IsUUID('loose')改username域（@IsString each + @MaxLength(100)，
 * 对齐users.username实列varchar(100)），UUID格式校验废止——
 * 非UUID串是合法username形状，DTO放行；查无名→service层400 UNKNOWN_MENTION
 * （严格语义由 comment.mentions-resolver.spec 锁定，A/B两面共用同一CommentService.create）。
 * notifyUsers不在本卡范围：@IsUUID('loose')保持不放松。
 * swagger契约同步：example改username例（design§六：对外契约文档变化，T6口径一致）。
 */
const TASK_ID = '88685f86-6f08-496b-a95f-2db11dced3e1';

const make = (mentions: unknown) =>
  plainToInstance(CreateCommentDto, { taskId: TASK_ID, content: 'x', mentions } as any);

describe('CreateCommentDto.mentions contract (v1.4-B1 face-B DTO alignment)', () => {
  it('should_accept_username_array_at_dto_level_fe_contract', async () => {
    // design§四.1面B放行实证：username数组过DTO（0错误=全局ValidationPipe同款校验器）
    const errors = await validate(make(['claw2-qa', 'dev1']));
    expect(errors).toHaveLength(0);
  });

  it('should_not_reject_non_uuid_string_at_dto_level_flip_proof', async () => {
    // design§四.1翻转实证：'not-a-uuid'是合法username形状，原@IsUUID('loose')拒、现DTO放行
    const errors = await validate(make(['not-a-uuid']));
    expect(errors).toHaveLength(0);
  });

  it('should_accept_mention_entry_exactly_100_chars_maxlength_boundary', async () => {
    // design§四.2边界：100字符=username列宽上限，放行
    const errors = await validate(make(['a'.repeat(100)]));
    expect(errors).toHaveLength(0);
  });

  it('should_reject_mention_entry_101_chars_exceeds_maxlength_100', async () => {
    // design§四.2：101字符→DTO拒（MaxLength(100)实证，对齐users.username varchar(100)）
    const errors = await validate(make(['a'.repeat(101)]));
    expect(errors.some((e) => e.property === 'mentions')).toBe(true);
  });

  it('should_accept_empty_mentions_array_at_dto_level', async () => {
    // design§四.4：mentions:[]通过
    const errors = await validate(make([]));
    expect(errors).toHaveLength(0);
  });

  it('should_still_reject_non_uuid_notifyUsers_not_relaxed', async () => {
    // design§四.4面B侧：notifyUsers休眠字段，UUID校验未放松
    const dto = plainToInstance(CreateCommentDto, {
      taskId: TASK_ID,
      content: 'x',
      mentions: ['claw2-qa'],
      notifyUsers: ['not-a-uuid'],
    } as any);
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'notifyUsers')).toBe(true);
    expect(errors.some((e) => e.property === 'mentions')).toBe(false);
  });
});
