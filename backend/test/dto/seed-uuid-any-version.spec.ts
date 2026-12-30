import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateCommentDto } from '../../src/modules/comment/dto/comment.dto';
import { MarkAsReadDto } from '../../src/modules/notification/dto/notification.dto';
import { BatchCreateTaskDto, BatchDeleteTaskDto, BatchUpdateTaskDto } from '../../src/modules/task/dto/batch.dto';
import { SetDependenciesDto } from '../../src/modules/task/dto/task-dependency.dto';

/**
 * TD-2026-12-04-01: seed用户ID（a0000000-…模式）非RFC4122 v4, 原@IsUUID('4')在validation层即拒。
 * 修复: 8处@IsUUID('4',{each:true})放宽为@IsUUID('loose',{each:true})——纯RFC4122形状校验, 版本字节不限('all'仍钳[1-8]版本位, seed 0000版被拒, 实证后选loose)。
 * 锁: seed-pattern ID可过全部原v4钉死面（mentions/notifyUsers/notificationIds/tagIds/taskIds/dependsOnTaskIds）;
 *     非UUID垃圾值仍拒（校验弱化≠取消）。
 */
const SEED_USER = 'a0000000-0000-0000-0000-000000000001';
const SEED_AGENT = 'b0000000-0000-0000-0000-000000000002';
const V4_UUID = '88685f86-6f08-496b-a95f-2db11dced3e1';

describe('TD-2026-12-04-01 seed UUID any-version validation', () => {
  it('should_accept_seed_user_ids_in_comment_mentions_and_notify_users', async () => {
    const dto = plainToInstance(CreateCommentDto, {
      taskId: V4_UUID,
      content: 'hello',
      mentions: [SEED_USER, SEED_AGENT],
      notifyUsers: [SEED_USER],
    } as any);
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('should_accept_seed_pattern_ids_in_mark_as_read_batch', async () => {
    const dto = plainToInstance(MarkAsReadDto, { notificationIds: [SEED_USER, V4_UUID] } as any);
    expect(await validate(dto)).toHaveLength(0);
  });

  it('should_accept_seed_pattern_ids_in_batch_task_dtos', async () => {
    const create = plainToInstance(BatchCreateTaskDto, { tasks: [{ title: 'x' }], tagIds: [SEED_USER] } as any);
    const update = plainToInstance(BatchUpdateTaskDto, { taskIds: [SEED_AGENT], tagIds: [SEED_USER] } as any);
    const del = plainToInstance(BatchDeleteTaskDto, { taskIds: [SEED_USER] } as any);
    expect(await validate(create)).toHaveLength(0);
    expect(await validate(update)).toHaveLength(0);
    expect(await validate(del)).toHaveLength(0);
  });

  it('should_accept_seed_pattern_ids_in_set_dependencies', async () => {
    const dto = plainToInstance(SetDependenciesDto, { dependsOnTaskIds: [SEED_USER, SEED_AGENT] } as any);
    expect(await validate(dto)).toHaveLength(0);
  });

  it('should_still_reject_non_uuid_garbage_in_notifyUsers_after_relaxation', async () => {
    // v1.4-B1（design§四.5）：原mentions负例语义已迁移——mentions改username域（DTO只校验长度，
    // 查无名→service层400 UNKNOWN_MENTION，comment.mentions-resolver.spec锁定）；
    // 负例移至notifyUsers：不在本卡范围，UUID形状校验保持不放松。
    const dto = plainToInstance(CreateCommentDto, {
      taskId: V4_UUID,
      content: 'x',
      notifyUsers: ['not-a-uuid', '12345'],
    } as any);
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'notifyUsers')).toBe(true);
  });

  it('mentions_should_pass_non_uuid_strings_at_dto_layer_p1_contract', async () => {
    // v1.0.17 hotfix对齐（PM代位）：mentions=username数组（P1正典）——
    // DTO层仅IsString传输门；"garbage拒绝"语义移交服务层解析（查无→400 UNKNOWN_MENTION，
    // 见comment.mention-notification.spec.ts API-11c）。'not-a-uuid'为合法username形态。
    const dto = plainToInstance(CreateCommentDto, {
      taskId: V4_UUID,
      content: 'x',
      mentions: ['not-a-uuid', '12345'],
    } as any);
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'mentions')).toBe(false);
  });

  it('should_accept_username_shaped_mentions_at_dto_level_after_v14_b1_flip', async () => {
    // v1.4-B1翻转实证：非UUID串是合法username形状，mentions DTO不再拒（原负例语义迁移UNKNOWN_MENTION）
    const dto = plainToInstance(CreateCommentDto, {
      taskId: V4_UUID,
      content: 'x',
      mentions: ['not-a-uuid', 'claw2-qa'],
    } as any);
    expect(await validate(dto)).toHaveLength(0);
  });

  it('should_remain_compatible_with_v4_uuids_after_relaxation', async () => {
    const dto = plainToInstance(CreateCommentDto, {
      taskId: V4_UUID,
      content: 'x',
      mentions: [V4_UUID],
      notifyUsers: [V4_UUID],
    } as any);
    expect(await validate(dto)).toHaveLength(0);
  });
});
