/**
 * D-429-1/2回归钉（v1.0.20, QA存证18e524ca）:
 * THROTTLE_TTL_MS/THROTTLE_LIMIT env经ConfigService取出恒为string（ConfigModule无validationSchema）。
 * 原实现直接透传 → throttler storage `Date.now() + ttl` 字符串拼接 → expiresAt≈+5700年:
 *   D-429-1 桶永不过期不复位（AC-429-4破坏）; D-429-2 Retry-After返回1.797e14级恒定值非delta-seconds。
 * 修复: app.module useFactory经toPositiveInt数值化。本spec钉住"string env→数值输出"契约。
 */
import { toPositiveInt } from '../../src/app.module';

describe('toPositiveInt (throttle env coercion, D-429-1/2 root fix)', () => {
  it('should_coerce_string_env_values_to_numbers (env原始形态)', () => {
    expect(toPositiveInt('60000', 60000)).toBe(60000);
    expect(toPositiveInt('10', 10)).toBe(10);
  });

  it('should_return_number_type_never_string (拼接根因封口)', () => {
    const v = toPositiveInt('60000', 60000);
    expect(typeof v).toBe('number');
    expect(Date.now() + v).toBeGreaterThan(Date.now()); // 数值加法, 非字符串拼接
    expect(String(Date.now() + v).length).toBeLessThan(15); // 若仍拼接则为18位
  });

  it('should_fall_back_to_defaults_when_env_unset (undefined→默认)', () => {
    expect(toPositiveInt(undefined, 60000)).toBe(60000);
    expect(toPositiveInt(undefined, 10)).toBe(10);
  });

  it('should_fall_back_to_defaults_on_garbage_or_nonpositive_env (钳制)', () => {
    expect(toPositiveInt('abc', 60000)).toBe(60000);
    expect(toPositiveInt('0', 60000)).toBe(60000);
    expect(toPositiveInt('-5', 10)).toBe(10);
    expect(toPositiveInt('1e999', 10)).toBe(10); // Infinity→非有限
  });

  it('should_floor_fractional_values (正数取整语义)', () => {
    expect(toPositiveInt('60000.7', 60000)).toBe(60000);
    expect(toPositiveInt('10.9', 10)).toBe(10);
  });
});
