/**
 * v1.0.21 分页契约统一（pageSize预研简报51214459, PM GO 13:52三裁定C1/C2/C4）
 * ==========================================================================
 * C1: 默认值统一 page=1 / pageSize=20（全列表端点）
 * C2: 混合钳制口径 —— 合法但过界=放行钳制, 非法=拒绝（守卫完整性）:
 *   - pageSize: 未传→默认; 非整数/<1→400; >100→钳制100
 *   - page:     未传→1;    非整数→400;   <1→钳制1
 * C4: compat端点守卫化 + 无界take封堵（notifications 10^9拉全表缺口, NPF-PG-5）
 * 不变量: cursor端点incremental的limit 400钳守维持不变（NPF-PG-7现行为钉）。
 * ==========================================================================
 */
import { BadRequestException } from '@nestjs/common';
import { Transform } from 'class-transformer';

export const PAGE_SIZE_CAP = 100;
export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;

function toIntOrThrow(raw: unknown, field: string, fallback: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n)) {
    throw new BadRequestException(`${field} must be an integer`);
  }
  return n;
}

/**
 * compat端点分页参数统一入口（无DTO面）:
 * pageSize未传→defaultPageSize; 非整数/<1→400; >cap→cap; page未传→1; 非整数→400; <1→1
 */
export function resolvePagination(
  rawPage: unknown,
  rawPageSize: unknown,
  defaultPageSize = DEFAULT_PAGE_SIZE,
): { page: number; pageSize: number } {
  const page = toIntOrThrow(rawPage, 'page', DEFAULT_PAGE);
  const pageSize = toIntOrThrow(rawPageSize, 'pageSize', defaultPageSize);
  if (pageSize < 1) {
    throw new BadRequestException('pageSize must be >= 1');
  }
  return { page: Math.max(page, 1), pageSize: Math.min(pageSize, PAGE_SIZE_CAP) };
}

/**
 * 钳制纯函数（可单测直调）: 整数过界→钳; NaN/小数原样透传（交给@IsInt→400）
 */
export const clampPageSizeValue = (value: unknown): unknown =>
  typeof value === 'number' && Number.isInteger(value) && value > PAGE_SIZE_CAP ? PAGE_SIZE_CAP : value;

export const clampPageValue = (value: unknown): unknown =>
  typeof value === 'number' && Number.isInteger(value) && value < 1 ? 1 : value;

/** DTO装饰器用钳制Transform（@Type(()=>Number)之后挂） */
export const ClampPageSizeTransform = () => Transform(({ value }) => clampPageSizeValue(value));

export const ClampPageTransform = () => Transform(({ value }) => clampPageValue(value));
