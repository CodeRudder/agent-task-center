/**
 * v1.0.21 分页契约钉（NPF-PG-1~7, 预研简报51214459+PM GO 13:52三裁定C1/C2/C4）
 * 口径: C1默认20/20统一｜C2混合钳制（合法过界→钳, 非法→400）｜C4 compat守卫化
 */
import { BadRequestException } from '@nestjs/common';
import { resolvePagination, PAGE_SIZE_CAP, clampPageSizeValue, clampPageValue } from '../../src/common/utils/pagination.util';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { QueryNotificationDto } from '../../src/modules/notification/dto/notification.dto';
import { QueryAgentCommentsDto } from '../../src/modules/agent-api/dto/agent-comment.dto';

describe('resolvePagination (compat端点守卫, C2)', () => {
  it('npf_pg_1_should_default_1_20_when_params_absent', () => {
    expect(resolvePagination(undefined, undefined)).toEqual({ page: 1, pageSize: 20 });
    expect(resolvePagination('', '')).toEqual({ page: 1, pageSize: 20 });
  });

  it('npf_pg_2_should_clamp_pagesize_over_100_to_cap', () => {
    expect(resolvePagination(1, 101).pageSize).toBe(100);
    expect(resolvePagination('2', '1000000').pageSize).toBe(PAGE_SIZE_CAP); // NPF-PG-5无界take封堵
  });

  it('npf_pg_3_should_400_pagesize_illegal', () => {
    for (const bad of [0, -5, 'abc', 20.5]) {
      expect(() => resolvePagination(1, bad as unknown as string)).toThrow(BadRequestException);
    }
  });

  it('d_pg_1_should_400_nan_boundary_never_default (NaN不可区分缺省注入vs显式垃圾)', () => {
    // QA R1: 全局pipe transform会向number型@Query缺省注入NaN——helper对NaN必须400
    // （修NaN→default会同时放行显式垃圾; 端点侧以string型@Query根治, NaN恒非法）
    expect(() => resolvePagination(NaN, 20)).toThrow(BadRequestException);
    expect(() => resolvePagination(1, NaN)).toThrow(BadRequestException);
  });

  it('d_pg_1_runtime_should_400_when_transform_injects_nan_into_handler (运行时缺口钉, PM令③)', async () => {
    // 模拟transform:true注入路径: 直调controller传NaN实参（=pipe向number型缺省注入后的形态）
    // 断言端点层400而非静默default——若未来有人把@Query改回number型, 此钉即炸
    const { TaskController } = require('../../src/modules/task/task.controller');
    const taskStub = { getStatusHistories: jest.fn(), findAll: jest.fn() };
    const commentStub = { findByTaskId: jest.fn() };
    const ctrl = new TaskController(taskStub as unknown as never, commentStub as unknown as never);
    await expect(
      ctrl.getTaskComments('8f01f8e3-8dde-407f-ab1b-0819a33c1fab', NaN as unknown as string, NaN as unknown as string),
    ).rejects.toThrow(BadRequestException);
    await expect(
      ctrl.getTaskHistory('8f01f8e3-8dde-407f-ab1b-0819a33c1fab', NaN as unknown as string, NaN as unknown as string),
    ).rejects.toThrow(BadRequestException);
    // 对照: string型在役形态（缺省undefined=pipe未注入）→默认1/20正常路径
    await ctrl.getTaskComments('8f01f8e3-8dde-407f-ab1b-0819a33c1fab');
    expect(commentStub.findByTaskId).toHaveBeenLastCalledWith('8f01f8e3-8dde-407f-ab1b-0819a33c1fab', 1, 20);
  });

  it('npf_pg_4_should_clamp_page_below_1_and_400_non_integer_page', () => {
    expect(resolvePagination(0, 20).page).toBe(1);
    expect(resolvePagination(-1, 20).page).toBe(1);
    expect(() => resolvePagination('1.5', 20)).toThrow(BadRequestException);
  });
});

describe('QueryNotificationDto guards (C4缺口封堵)', () => {
  it('npf_pg_5_should_default_and_clamp_when_oversized', async () => {
    const dto = plainToInstance(QueryNotificationDto, { page: '1', pageSize: '1000000000' });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.pageSize).toBe(100); // 原无界take→现钳100
    expect(dto.page).toBe(1);
  });

  it('npf_pg_3b_should_400_pagesize_zero_or_fractional', async () => {
    for (const bad of ['0', '-5', '20.5']) {
      const dto = plainToInstance(QueryNotificationDto, { pageSize: bad });
      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'pageSize')).toBe(true);
    }
  });

  it('npf_pg_1b_should_default_20_when_absent', async () => {
    const dto = plainToInstance(QueryNotificationDto, {});
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.page).toBe(1);
    expect(dto.pageSize).toBe(20); // C1统一
  });
});

describe('QueryAgentCommentsDto guards (C4 agent面缺口封堵)', () => {
  it('npf_pg_5b_should_clamp_and_reject_illegal', async () => {
    const over = plainToInstance(QueryAgentCommentsDto, { page: '1', pageSize: '500' });
    expect((await validate(over)).length).toBe(0);
    expect(over.pageSize).toBe(100);
    const bad = plainToInstance(QueryAgentCommentsDto, { pageSize: '0' });
    expect((await validate(bad)).some((e) => e.property === 'pageSize')).toBe(true);
  });
});

describe('ClampValue sanity (纯函数直调)', () => {
  it('should_pass_nan_and_fractional_through_for_isint_gate', () => {
    expect(clampPageSizeValue(Number('abc'))).toBeNaN(); // 原样透传→@IsInt拒
    expect(clampPageSizeValue(20.5)).toBe(20.5); // 非整数不钳→@IsInt拒
    expect(clampPageSizeValue(101)).toBe(100);
    expect(clampPageValue(0)).toBe(1);
    expect(clampPageValue(-3)).toBe(1);
    expect(clampPageValue(1.5)).toBe(1.5);
  });
});
