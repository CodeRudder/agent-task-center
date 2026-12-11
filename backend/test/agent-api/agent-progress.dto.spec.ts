import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateProgressDto } from '../../src/modules/agent-api/dto/agent-task.dto';

/**
 * PM-expanded P2 coverage (fix/coverage-batch1): progress contract must hold on
 * BOTH planes — /tasks/:id/progress (task plane, see test/task-progress.pipe.spec.ts)
 * AND /agent/tasks/:id/progress (agent plane, THIS spec).
 *
 * Agent-plane UpdateProgressDto goes through the same global ValidationPipe
 * (src/main.ts, enableImplicitConversion pinned false), so the historical
 * v1.1.2 defect (progress:"50" silently coerced to 50 past @IsInt) applies
 * here identically. These tests pin the contract on this surface so a
 * single-plane fix can never leave a死角.
 */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  // MUST mirror src/main.ts — including the explicit pin (regression target).
  transformOptions: { enableImplicitConversion: false },
});

const transformBody = (payload: unknown, metatype: new () => object) =>
  pipe.transform(payload, { type: 'body', metatype: metatype as never });

describe('agent平面 progress DTO contract (PATCH /agent/tasks/:id/progress)', () => {
  it('should_accept_progress_when_valid_integer_on_agent_plane', async () => {
    for (const progress of [0, 50, 100]) {
      const dto = (await transformBody({ progress }, UpdateProgressDto)) as UpdateProgressDto;
      expect(dto.progress).toBe(progress);
    }
  });

  it('should_reject_progress_when_out_of_range_on_agent_plane', async () => {
    for (const bad of [-1, 101, 1000]) {
      await expect(transformBody({ progress: bad }, UpdateProgressDto)).rejects.toThrow(BadRequestException);
    }
  });

  it('should_reject_progress_when_float_on_agent_plane', async () => {
    await expect(transformBody({ progress: 50.5 }, UpdateProgressDto)).rejects.toThrow(BadRequestException);
  });

  it('should_reject_progress_when_string_on_agent_plane', async () => {
    // Regression target: implicit conversion would coerce "50" -> 50 and pass.
    await expect(transformBody({ progress: '50' }, UpdateProgressDto)).rejects.toThrow(BadRequestException);
  });

  it('should_reject_missing_progress_on_agent_plane', async () => {
    await expect(transformBody({}, UpdateProgressDto)).rejects.toThrow(BadRequestException);
  });

  it('should_reject_unknown_property_on_agent_plane_whitelist_contract', async () => {
    await expect(transformBody({ progress: 50, bogusField: 1 }, UpdateProgressDto)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('should_preserve_optional_note_when_progress_valid', async () => {
    const dto = (await transformBody(
      { progress: 80, note: 'phase 2 done' },
      UpdateProgressDto,
    )) as UpdateProgressDto;
    expect(dto.progress).toBe(80);
    expect(dto.note).toBe('phase 2 done');
  });

  it('should_reject_non_string_note_on_agent_plane', async () => {
    const dto = plainToInstance(UpdateProgressDto, { progress: 80, note: 123 } as never);
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'note')).toBe(true);
  });

  it('should_reject_null_progress_with_progress_required_message_on_agent_plane', async () => {
    // F5 (PM令0515): agent-plane null-progress rejection must carry the same
    // PROGRESS_REQUIRED message contract as the task plane (647ae0a).
    const dto = plainToInstance(UpdateProgressDto, { progress: null } as never);
    const errors = await validate(dto);
    const progressError = errors.find((e) => e.property === 'progress');
    expect(progressError).toBeDefined();
    expect(progressError?.constraints?.isInt).toContain('PROGRESS_REQUIRED');
  });
});
