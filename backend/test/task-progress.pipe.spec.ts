import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateTaskDto, UpdateProgressDto } from '../src/modules/task/dto/task.dto';

/**
 * P2 progress pipeline regression (fix/coverage-batch1).
 *
 * Reproduces the FULL global pipeline semantics from src/main.ts with the REAL
 * ValidationPipe (no Nest app / DB needed) — DTO-level unit tests in
 * task.dto.spec.ts cannot catch pipe misconfiguration, which is exactly how the
 * deployed v1.1.2 image silently coerced progress:"50" -> 50 past @IsInt via
 * enableImplicitConversion:true (QA P2 #1: `property progress should not exist`
 * era). These tests pin the contract:
 *   progress (optional, integer 0..100) accepts; float and string reject.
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

describe('P2 progress pipeline (ValidationPipe semantics mirror of main.ts)', () => {
  it('should_accept_progress_when_valid_integer_on_create', async () => {
    for (const progress of [0, 50, 100]) {
      const dto = (await transformBody({ title: 'p2-pipe-probe', progress }, CreateTaskDto)) as CreateTaskDto;
      expect(dto.progress).toBe(progress);
    }
  });

  it('should_accept_create_when_progress_absent', async () => {
    const dto = (await transformBody({ title: 'p2-pipe-probe' }, CreateTaskDto)) as CreateTaskDto;
    expect(dto.progress).toBeUndefined();
  });

  it('should_reject_null_progress_through_pipe_on_create', async () => {
    // BUG-V106-01 same-source gap: explicit progress:null must 400 at the pipe
    // (PROGRESS_REQUIRED), mirroring main.ts pipeline semantics — never reaches
    // service/DB as SET progress=NULL.
    await expect(
      transformBody({ title: 'p2-pipe-probe', progress: null }, CreateTaskDto),
    ).rejects.toThrow(BadRequestException);
  });

  it('should_reject_progress_when_out_of_range_on_create', async () => {
    for (const progress of [-1, 101, 1000]) {
      await expect(transformBody({ title: 'p2-pipe-probe', progress }, CreateTaskDto)).rejects.toThrow(
        BadRequestException,
      );
    }
  });

  it('should_reject_progress_when_float_on_create', async () => {
    await expect(transformBody({ title: 'p2-pipe-probe', progress: 50.5 }, CreateTaskDto)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('should_reject_progress_when_string_on_create', async () => {
    // Regression target: implicit conversion would coerce "50" -> 50 and pass.
    await expect(transformBody({ title: 'p2-pipe-probe', progress: '50' }, CreateTaskDto)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('should_reject_unknown_property_on_create_whitelist_contract', async () => {
    await expect(
      transformBody({ title: 'p2-pipe-probe', bogusField: 1 }, CreateTaskDto),
    ).rejects.toThrow(BadRequestException);
  });

  it('should_accept_valid_progress_and_reject_bad_progress_on_update_progress_endpoint', async () => {
    const ok = (await transformBody({ progress: 0 }, UpdateProgressDto)) as UpdateProgressDto;
    expect(ok.progress).toBe(0);
    for (const bad of ['0', 50.5, -1, 101]) {
      await expect(transformBody({ progress: bad }, UpdateProgressDto)).rejects.toThrow(BadRequestException);
    }
  });
});
