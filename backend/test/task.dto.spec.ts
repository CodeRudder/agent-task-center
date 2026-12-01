import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateTaskDto, UpdateProgressDto } from '../src/modules/task/dto/task.dto';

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

  it('should_allow_omitting_progress_on_create', async () => {
    const dto = plainToInstance(CreateTaskDto, { ...validBase });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('should_enforce_progress_range_on_update_progress_endpoint', async () => {
    const ok = plainToInstance(UpdateProgressDto, { progress: 100 });
    expect(await validate(ok)).toHaveLength(0);

    const bad = plainToInstance(UpdateProgressDto, { progress: 150 });
    const errors = await validate(bad);
    expect(errors.some((e) => e.property === 'progress')).toBe(true);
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
