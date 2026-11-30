import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from '../../src/modules/auth/strategies/jwt.strategy';
import { AuthService } from '../../src/modules/auth/auth.service';

describe('JwtStrategy (V5 P2 - 跨平面JWT分流)', () => {
  let strategy: JwtStrategy;
  const authService = { findById: jest.fn() };
  const configService = { get: jest.fn().mockReturnValue('test-secret') };

  beforeEach(() => {
    jest.clearAllMocks();
    strategy = new JwtStrategy(configService as any, authService as any);
  });

  it('should_reject_agent_access_jwt_on_user_plane_with_403', async () => {
    await expect(
      strategy.validate({ sub: 'agent:uuid-1', type: 'agent_access', role: 'worker_agent' }),
    ).rejects.toThrow(ForbiddenException);
    expect(authService.findById).not.toHaveBeenCalled();
  });

  it('should_resolve_normal_user_jwt_payload', async () => {
    authService.findById.mockResolvedValue({
      id: 'u1', email: 'a@b.c', displayName: 'Admin', role: 'admin',
    });
    const user = await strategy.validate({ sub: 'u1' });
    expect(user).toEqual({ id: 'u1', email: 'a@b.c', name: 'Admin', role: 'admin' });
  });

  it('should_reject_when_user_not_found', async () => {
    authService.findById.mockResolvedValue(null);
    await expect(strategy.validate({ sub: 'ghost' })).rejects.toThrow(UnauthorizedException);
  });
});
