import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateTaskDto, UpdateProgressDto, UpdateTaskDto } from '../src/modules/task/dto/task.dto';

describe('Task DTO validation (P2 progress field contract)', () => {
  const validBase = { title: 'Valid task title' };

  it('should_accept_integer_progress_between_0_and_100_on_create', async () => {
    for (const progress of [0, 50, 100]) {
      const dto = plainToInstance(CreateTaskDto, { ...validBase, progress });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    }
  });

  it('should_reject_progress_out_of_range_on_create', async () => {
    for (const progress of [-1, 101, 1000]) {
      const dto = plainToInstance(CreateTaskDto, { ...validBase, progress });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some((e) => e.property === 'progress')).toBe(true);
    }
  });

  it('should_reject_non_integer_progress_on_create', async () => {
    const dto = plainToInstance(CreateTaskDto, { ...validBase, progress: 12.5 });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'progress')).toBe(true);
  });

  it('should_reject_string_progress_on_create', async () => {
    // P2 regression: no implicit coercion — progress:"50" must NOT pass @IsInt.
    // Pipe-level enforcement is pinned in test/task-progress.pipe.spec.ts.
    const dto = plainToInstance(CreateTaskDto, { ...validBase, progress: '50' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'progress')).toBe(true);
  });

  it('should_allow_omitting_progress_on_create', async () => {
    const dto = plainToInstance(CreateTaskDto, { ...validBase });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('should_reject_null_progress_on_create', async () => {
    // BUG-V106-01 same-source gap: progress:null must 400 (PROGRESS_REQUIRED),
    // not flow into SET progress=NULL on a NOT NULL column.
    const dto = plainToInstance(CreateTaskDto, { ...validBase, progress: null });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'progress')).toBe(true);
  });

  it('should_reject_null_progress_on_update_task_dto', async () => {
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, title: 'x', progress: null });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'progress')).toBe(true);
  });

  it('should_allow_omitting_progress_on_update_task_dto', async () => {
    // Absent progress key = partial update untouched; must stay 0-error.
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, title: 'x' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('should_reject_whitespace_only_title_on_create', async () => {
    // BUG-V106-02: POST title='   ' previously passed @Length on raw whitespace -> 201.
    // Fix mirrors UpdateTaskDto: trim Transform then Length(1,100) rejects blank.
    const dto = plainToInstance(CreateTaskDto, { ...validBase, title: '    ' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'title')).toBe(true);
  });

  it('should_trim_title_leading_trailing_whitespace_on_create', async () => {
    const dto = plainToInstance(CreateTaskDto, { ...validBase, title: '  padded  ' });
    expect(dto.title).toBe('padded');
    expect(await validate(dto)).toHaveLength(0);
  });

  it('should_enforce_progress_range_on_update_progress_endpoint', async () => {
    const ok = plainToInstance(UpdateProgressDto, { progress: 100 });
    expect(await validate(ok)).toHaveLength(0);

    const bad = plainToInstance(UpdateProgressDto, { progress: 150 });
    const errors = await validate(bad);
    expect(errors.some((e) => e.property === 'progress')).toBe(true);
  });

  it('should_reject_null_progress_on_update_progress_endpoint_with_progress_required_message', async () => {
    // PM裁决04:36: UpdateProgressDto拒null统一PROGRESS_REQUIRED口径 (与Create/Update双DTO一致)
    const dto = plainToInstance(UpdateProgressDto, { progress: null });
    const errors = await validate(dto);
    const progressError = errors.find((e) => e.property === 'progress');
    expect(progressError).toBeDefined();
    expect(progressError.constraints.isInt).toContain('PROGRESS_REQUIRED');
  });

  it('should_accept_progress_with_expectedVersion_on_update_task_dto', async () => {
    // §8.1 contract: expectedVersion required (optimistic lock), progress 0-100 allowed.
    const { UpdateTaskDto } = await import('../src/modules/task/dto/task.dto');
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, title: 'x', progress: 50 });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('should_reject_update_task_dto_without_expectedVersion', async () => {
    // VERSION_MISSING -> 400 (frontend task.service contract note)
    const { UpdateTaskDto } = await import('../src/modules/task/dto/task.dto');
    const dto = plainToInstance(UpdateTaskDto, { title: 'x', progress: 50 });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'expectedVersion')).toBe(true);
  });
});

describe('Defect B + QA regression matrix (R8-R10, v105 report)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { UpdateTaskDto } = require('../src/modules/task/dto/task.dto') as typeof import('../src/modules/task/dto/task.dto');

  it('R9: should_reject_status_via_patch_with_TASK_STATUS_IMMUTABLE_HERE', async () => {
    const dto = plainToInstance(UpdateTaskDto, {
      expectedVersion: 1,
      status: 'completed',
    });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'status')).toBe(true);
    const messages = JSON.stringify(errors.map((e) => e.constraints));
    expect(messages).toContain('TASK_STATUS_IMMUTABLE_HERE');
    expect(messages).toContain('/tasks/:id/status');
  });

  it('R10: should_report_VERSION_MISSING_when_expectedVersion_absent', async () => {
    const dto = plainToInstance(UpdateTaskDto, { title: 'x' });
    const errors = await validate(dto);
    expect(JSON.stringify(errors.map((e) => e.constraints))).toContain('VERSION_MISSING');
  });

  it('R10: should_report_VERSION_MISSING_when_expectedVersion_not_integer', async () => {
    const dto = plainToInstance(UpdateTaskDto, { title: 'x', expectedVersion: 1.5 });
    const errors = await validate(dto);
    expect(JSON.stringify(errors.map((e) => e.constraints))).toContain('VERSION_MISSING');
  });

  it('R10: should_report_VERSION_MISSING_when_expectedVersion_is_string', async () => {
    // P2 progress fix companion: expectedVersion:"7" must NOT be coerced to 7
    // (implicit conversion pinned OFF in main.ts) — string version = 400.
    const dto = plainToInstance(UpdateTaskDto, { title: 'x', progress: 50, expectedVersion: '7' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'expectedVersion')).toBe(true);
    expect(JSON.stringify(errors.map((e) => e.constraints))).toContain('VERSION_MISSING');
  });

  it('R10: should_report_VERSION_MISSING_when_expectedVersion_absent_with_progress_payload', async () => {
    // §3.2: progress-only PATCH still requires expectedVersion.
    const dto = plainToInstance(UpdateTaskDto, { progress: 50 });
    const errors = await validate(dto);
    expect(JSON.stringify(errors.map((e) => e.constraints))).toContain('VERSION_MISSING');
  });

  it('matrix: should_reject_whitespace_only_title_after_trim', async () => {
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, title: '    ' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'title')).toBe(true);
  });

  it('matrix: should_reject_title_over_100_chars_on_update', async () => {
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, title: 'x'.repeat(101) });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'title')).toBe(true);
  });

  it('matrix: should_reject_description_over_2000_chars_on_update', async () => {
    const dto = plainToInstance(UpdateTaskDto, {
      expectedVersion: 1,
      description: 'x'.repeat(2001),
    });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'description')).toBe(true);
  });

  it('matrix: should_allow_null_description_on_update_as_clear_semantics', async () => {
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, description: null });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('matrix: should_trim_title_leading_trailing_whitespace', async () => {
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, title: '  padded  ' });
    expect(dto.title).toBe('padded');
  });
});

describe('BUG-V106-01 regression: title null handling on PATCH /tasks/:id', () => {
  it('should_reject_null_title_with_400_when_title_present_but_null', async () => {
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, title: null });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'title')).toBe(true);
    const titleError = errors.find((e) => e.property === 'title');
    expect(titleError?.constraints).toBeDefined();
    expect(JSON.stringify(titleError?.constraints)).toContain('TITLE_REQUIRED');
  });

  it('should_allow_absent_title_on_partial_update_when_title_key_missing', async () => {
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, progress: 42 });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'title')).toBe(false);
  });

  it('should_keep_valid_title_accepted_after_null_guard_added', async () => {
    const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, title: '  still valid  ' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'title')).toBe(false);
  });

  it('should_reject_null_title_on_create_when_title_null', async () => {
    const dto = plainToInstance(CreateTaskDto, { title: null });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'title')).toBe(true);
  });
});

describe('UpdateTaskDto progress合同 (P2修复补齐: PATCH /tasks/:id)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { UpdateTaskDto } = require('../src/modules/task/dto/task.dto') as typeof import('../src/modules/task/dto/task.dto');

  it('should_accept_progress_when_valid_integer_on_update_task', async () => {
    for (const progress of [0, 50, 100]) {
      const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, progress });
      const errors = await validate(dto);
      expect(errors.filter((e) => e.property === 'progress')).toHaveLength(0);
    }
  });

  it('should_reject_progress_when_out_of_range_on_update_task', async () => {
    for (const progress of [-1, 101, 1000]) {
      const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, progress });
      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'progress')).toBe(true);
    }
  });

  it('should_reject_progress_when_non_number_on_update_task', async () => {
    // 非数字: 字符串("50"不得隐式转换)/浮点/布尔/null 均须被拒 (pipe级回归见task-progress.pipe.spec.ts)
    for (const bad of ['50', 50.5, true]) {
      const dto = plainToInstance(UpdateTaskDto, { expectedVersion: 1, progress: bad as unknown as number });
      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'progress')).toBe(true);
    }
  });
});
