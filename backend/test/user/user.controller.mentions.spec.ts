import { UserController } from '../../src/modules/user/user.controller';
import { Roles, ROLES_KEY } from '../../src/common/decorators/roles.decorator';

/**
 * v1.0.16 issue#3 控制器契约（kickoff终裁④）：
 * - GET /users/mentions 仅登录态（全局JwtAuthGuard），无@Roles —— API-4/5/6路由级前提
 * - GET /users 保持@Roles('admin')（§1.1b：策略不变，防修A阔B —— API-2/3锚）
 */
describe('UserController.mentions 路由契约 (v1.0.16 issue#3)', () => {
  let ctrl: UserController;
  const svcMock = {
    findById: jest.fn(),
    findAll: jest.fn(),
    findMentions: jest.fn(async () => [
      { id: 'u1', username: 'alice', displayName: 'Alice' },
    ]),
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    ctrl = new UserController(svcMock);
  });

  const handlerOf = (name: keyof UserController & string) =>
    Object.getOwnPropertyDescriptor(UserController.prototype, name)?.value;

  it('should_have_no_roles_metadata_on_mentions_handler', () => {
    const handler = handlerOf('findMentions');
    expect(handler).toBeDefined();
    // 无@Roles：Roles元数据缺失 → 全局JwtAuthGuard即唯一闸（登录态全员可达）
    expect(Reflect.getMetadata(ROLES_KEY, handler as any)).toBeUndefined();
  });

  it('should_keep_admin_roles_on_findAll_handler', () => {
    const handler = handlerOf('findAll');
    expect(handler).toBeDefined();
    expect(Reflect.getMetadata(ROLES_KEY, handler as any)).toEqual(['admin']);
  });

  it('should_delegate_findMentions_to_service_and_return_bare_array', async () => {
    const result = await ctrl.findMentions();
    expect(svcMock.findMentions).toHaveBeenCalledTimes(1);
    expect(Array.isArray(result)).toBe(true);
    expect(Object.keys(result[0]).sort()).toEqual(['displayName', 'id', 'username']);
  });

  it('should_import_roles_decorator_consistently', () => {
    // 防护栏：装饰器仍在使用（findAll依赖），防误删import导致策略静默失效
    expect(typeof Roles).toBe('function');
  });
});
