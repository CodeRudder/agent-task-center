import 'reflect-metadata';
import { validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { LoginDto } from '../../src/modules/auth/dto/auth.dto';

/**
 * v1.0.18 B1 契约钉样板（PM代位，C09模式）——接缝#1 POST /auth/login
 *
 * B1清单v1（team-docs/planning/2026-12-12-v1018-b1-seam-inventory-v1-pm.md）高优首批。
 * 钉法与v1.0.17 comment-mention-dto-contract同源：plainToInstance+validateSync(whitelist)
 * 模拟全局ValidationPipe(whitelist+forbidNonWhitelisted+transform)层契约。
 *
 * 实证背景：FE LoginCredentials类型声明含 rememberMe?: boolean（src/types/auth.ts L19），
 * BE LoginDto白名单无此键——forbidNonWhitelisted=true 下一旦真传即400。
 * 今日FE真实调用链(authStore L39)未透传该键故未爆——本钉将其固化为契约警示。
 */
describe('LoginDto → /auth/login 契约（FE LoginCredentials形状）', () => {
  const validate = (payload: any) => {
    const dto = plainToInstance(LoginDto, payload);
    return validateSync(dto, { whitelist: true, forbidNonWhitelisted: true });
  };

  it('AL-C1 FE真实载荷{email,password}应通过（现役调用链形状）', () => {
    const errors = validate({ email: 'user@example.com', password: 'password123' });
    expect(errors).toHaveLength(0);
  });

  it('AL-C2 rememberMe字段应拒（白名单外——LoginCredentials类型陷阱钉）', () => {
    const errors = validate({ email: 'user@example.com', password: 'password123', rememberMe: true });
    expect(errors.some((e) => e.property === 'rememberMe')).toBe(true);
  });

  it('AL-C3 非email格式应拒', () => {
    const errors = validate({ email: 'not-an-email', password: 'password123' });
    expect(errors.some((e) => e.property === 'email')).toBe(true);
  });

  it('AL-C4 password缺省应拒', () => {
    const errors = validate({ email: 'user@example.com' });
    expect(errors.some((e) => e.property === 'password')).toBe(true);
  });

  it('AL-C5 email缺省应拒', () => {
    const errors = validate({ password: 'password123' });
    expect(errors.some((e) => e.property === 'email')).toBe(true);
  });
});
