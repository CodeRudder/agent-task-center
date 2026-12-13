import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { TaskController } from '../src/modules/task/task.controller';
import { TaskService } from '../src/modules/task/services/task.service';

/**
 * D-PG-1同型根治合同钉（遗留池 "incremental limit同型注入"）:
 * 全局ValidationPipe transform:true曾向缺省number型@Query('limit')注入NaN
 * → 无参调用恒400不default。根治: @Query改string型（同b6b10bb口径）。
 *
 * 合同（与changelog v1.0.21不变式对齐）:
 *   - absent limit        -> default 20（恢复Swagger "default: 20" 承诺）
 *   - 显式合法值          -> 原样透传
 *   - 显式空串/垃圾/NaN   -> 400恒不default（区分度保住）
 *   - limit<1 / >100      -> 400（不变式: cursor端点不做C2钳制）
 */
describe('TaskController.findIncremental limit contract (D-PG-1 same-type cure)', () => {
  let controller: TaskController;
  const svc = {
    findIncremental: jest
      .fn()
      .mockResolvedValue({ data: [], hasMore: false, nextCursor: null }),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [TaskController],
    })
      .useMocker((token) => (token === TaskService ? svc : jest.fn()))
      .compile();
    controller = module.get(TaskController);
  });

  beforeEach(() => svc.findIncremental.mockClear());

  it('should_default_limit_to_20_when_limit_absent', async () => {
    await controller.findIncremental(undefined, undefined);
    expect(svc.findIncremental).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 20 }),
    );
  });

  it('should_passthrough_explicit_valid_limit_when_given', async () => {
    await controller.findIncremental(undefined, '5');
    expect(svc.findIncremental).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 5 }),
    );
  });

  it('should_reject_when_limit_is_empty_string', async () => {
    await expect(
      controller.findIncremental(undefined, ''),
    ).rejects.toThrow(BadRequestException);
    expect(svc.findIncremental).not.toHaveBeenCalled();
  });

  it('should_reject_when_limit_is_non_numeric_garbage', async () => {
    await expect(
      controller.findIncremental(undefined, 'abc'),
    ).rejects.toThrow(BadRequestException);
    expect(svc.findIncremental).not.toHaveBeenCalled();
  });

  it('should_reject_when_limit_below_1', async () => {
    await expect(
      controller.findIncremental(undefined, '0'),
    ).rejects.toThrow(BadRequestException);
  });

  it('should_reject_when_limit_above_100_no_clamp_cursor_invariant', async () => {
    await expect(
      controller.findIncremental(undefined, '101'),
    ).rejects.toThrow(BadRequestException);
    expect(svc.findIncremental).not.toHaveBeenCalled();
  });

  it('should_reject_when_limit_is_non_integer_float', async () => {
    await expect(
      controller.findIncremental(undefined, '2.5'),
    ).rejects.toThrow(BadRequestException);
  });
});
