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

  // P2-5 (QA观察项①): agent平面与主平面口径对齐——null/缺省文案必须携带PROGRESS_REQUIRED
  // （结构化文案在getResponse().message数组，catch-and-inspect同主平面spec）
  const expectProgressCodedCopy = async (payload: unknown) => {
    await expect(transformBody(payload, UpdateProgressDto)).rejects.toThrow(BadRequestException);
    try {
      await transformBody(payload, UpdateProgressDto);
    } catch (e) {
      const resp = (e as BadRequestException).getResponse() as any;
      const msgs: string[] = Array.isArray(resp.message) ? resp.message : [resp.message];
      expect(msgs.some((m) => m.includes('PROGRESS_REQUIRED'))).toBe(true);
      for (const m of msgs) expect(m).toMatch(/^(PROGRESS_REQUIRED|PROGRESS_RANGE):/);
    }
  };

  it('should_reject_progress_null_with_progress_required_copy_on_agent_plane', async () => {
    await expectProgressCodedCopy({ progress: null });
  });

  it('should_reject_progress_absent_with_progress_required_copy_on_agent_plane', async () => {
    await expectProgressCodedCopy({});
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
});
