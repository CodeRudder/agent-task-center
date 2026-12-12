import { toUserSummary } from '../../src/modules/user/dto/user-summary.dto';
import { User } from '../../src/modules/user/entities/user.entity';

/**
 * v1.0.16 issue#3 套件v3 · API-12（kickoff终裁⑦，PM登记）：
 * comment面User关系出参=UserSummary六字段键集封闭断言（含displayName）
 * ——BUG-2026-12-12-01 BE侧锚：displayName在投影内，纯FE字段名错（comment.user?.name读不存在字段）
 * 与AC-2零PII封闭断言同风格：防字段漂移与PII回潜双向护栏
 */
describe('toUserSummary 六字段投影 (套件v3 API-12, BUG-V108-03口径)', () => {
  const entity = {
    id: 'u1',
    username: 'alice',
    email: 'alice@example.com',
    password: 'hashed-secret',
    displayName: 'Alice',
    avatarUrl: null,
    role: 'user',
    isActive: true,
    lastLoginAt: new Date('2026-12-01'),
  } as unknown as User;

  it('API-12 should_project_exactly_6_keys_including_displayName', () => {
    const out = toUserSummary(entity) as unknown as Record<string, unknown>;
    expect(Object.keys(out).sort()).toEqual(
      ['avatarUrl', 'displayName', 'id', 'isActive', 'role', 'username'].sort(),
    );
    expect(out.displayName).toBe('Alice');
    expect(out.username).toBe('alice');
  });

  it('API-12b should_never_leak_pii_fields', () => {
    const out = toUserSummary(entity) as unknown as Record<string, unknown>;
    expect(out).not.toHaveProperty('email');
    expect(out).not.toHaveProperty('password');
    expect(out).not.toHaveProperty('lastLoginAt');
    expect(JSON.stringify(out)).not.toContain('alice@example.com');
    expect(JSON.stringify(out)).not.toContain('hashed-secret');
  });

  it('should_pass_through_null_user_semantics', () => {
    expect(toUserSummary(null)).toBeNull();
    expect(toUserSummary(undefined)).toBeNull();
  });
});
