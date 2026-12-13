import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { QueryTaskDto } from '../src/modules/task/dto/task.dto';
import { GetStatusHistoriesQuery } from '../src/modules/task/dto/update-task-status.dto';

// BUG-V106-05: numeric query guards via DTO (implicit conversion OFF since v1.0.7)
// + D-team red line: legacy legal query keys must NOT newly 400.
// + D-PG-2 (2026-12-14): C1默认20可达(prefill遮蔽根除) + C2 pageSize>100钳100对齐; page<1→400口径维持（QA TC-NAN-31）.
describe('QueryTaskDto (GET /tasks, BUG-V106-04/-05)', () => {
  // D-PG-2 (QA R1实测反转, PM裁决04:28): 预填10曾遮蔽service默认20 → C1统一20可达
  it('should_apply_defaults_when_params_absent (D-PG-2: C1默认20可达)', async () => {
    const dto = plainToInstance(QueryTaskDto, {});
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.page).toBe(1);
    expect(dto.pageSize).toBe(20);
  });

  it('should_400_when_page_is_zero_previously_silently_swallowed', async () => {
    const dto = plainToInstance(QueryTaskDto, { page: '0' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'page')).toBe(true);
  });

  it('should_400_when_pageSize_negative_buggy_500_path', async () => {
    const dto = plainToInstance(QueryTaskDto, { pageSize: '-5' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'pageSize')).toBe(true);
  });

  // v1.0.21 C2+D-PG-2: >100→钳100（changelog"原400拒绝"废止, QA TC-NAN-31口径）
  it('should_clamp_pageSize_101_to_100_when_over_cap (C2+D-PG-2)', async () => {
    const dto = plainToInstance(QueryTaskDto, { pageSize: '101' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.pageSize).toBe(100);
  });

  // C2不变面: 非整数仍400（钳制只对整数过界生效）
  it('should_400_when_pageSize_non_integer_over_cap (C2不变面)', async () => {
    const dto = plainToInstance(QueryTaskDto, { pageSize: '20.5' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'pageSize')).toBe(true);
  });

  it('should_400_when_pageSize_not_numeric', async () => {
    const dto = plainToInstance(QueryTaskDto, { pageSize: 'abc' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'pageSize')).toBe(true);
  });

  it('should_accept_numeric_strings_via_type_conversion', async () => {
    const dto = plainToInstance(QueryTaskDto, { page: '2', pageSize: '20' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.page).toBe(2);
    expect(dto.pageSize).toBe(20);
  });

  it('should_accept_legacy_keys_without_new_400_red_line', async () => {
    const dto = plainToInstance(QueryTaskDto, {
      tags: ['urgent', 'backend'],
      parentId: 'p1',
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('should_accept_priority_low_bug_v106_04_binding', async () => {
    const dto = plainToInstance(QueryTaskDto, { priority: 'low' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.priority).toBe('low');
  });

  it('should_reject_unknown_status_enum', async () => {
    const dto = plainToInstance(QueryTaskDto, { status: 'archived-unknown' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'status')).toBe(true);
  });
});

describe('GetStatusHistoriesQuery numeric guards (BUG-V106-05 same-domain)', () => {
  // v1.0.21 C2混合钳制（预研简报51214459+PM GO 13:52）: 合法但过界=钳制放行, 非法=400
  it('should_clamp_page_negative_to_1_v1021_c2', async () => {
    const dto = plainToInstance(GetStatusHistoriesQuery, { page: '-1' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.page).toBe(1); // page<1→钳1（原@Min(1)拒绝）
  });

  it('should_clamp_limit_over_100_to_cap_v1021_c2', async () => {
    const dto = plainToInstance(GetStatusHistoriesQuery, { limit: '101' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.limit).toBe(100); // >100→钳100（原@Max(100)拒绝）
  });

  it('should_400_when_limit_non_integer_v1021_c2', async () => {
    const dto = plainToInstance(GetStatusHistoriesQuery, { limit: '20.5' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'limit')).toBe(true); // 非整数仍拒
  });

  it('should_pass_valid_pagination', async () => {
    const dto = plainToInstance(GetStatusHistoriesQuery, { page: '2', limit: '20' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.page).toBe(2);
    expect(dto.limit).toBe(20);
  });
});
