import { Test, TestingModule } from '@nestjs/testing';
import { ApiTokenGuard } from '../../src/modules/auth/guards/api-token.guard';
import { ApiTokenService } from '../../src/modules/agents/services/api-token.service';
import { JwtService } from '@nestjs/jwt';
import { UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

describe('ApiTokenGuard (V5 Sprint 1 - ADR-002)', () => {
  let guard: ApiTokenGuard;
  let apiTokenService: ApiTokenService;
  let jwtService: JwtService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApiTokenGuard,
        {
          provide: ApiTokenService,
          useValue: {
            validateApiTokenCached: jest.fn(),
          },
        },
        {
          provide: JwtService,
          useValue: {
            sign: jest.fn(),
            verify: jest.fn(),
          },
        },
        Reflector,
      ],
    }).compile();

    guard = module.get<ApiTokenGuard>(ApiTokenGuard);
    apiTokenService = module.get<ApiTokenService>(ApiTokenService);
    jwtService = module.get<JwtService>(JwtService);
  });

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  describe('canActivate', () => {
    const createCtx = (authHeader: string) => {
      const request: any = { headers: { authorization: authHeader } };
      return {
        request,
        switchToHttp: () => ({ getRequest: () => request }),
      } as any;
    };

    it('should_reject_request_without_authorization_header', async () => {
      const context = {
        switchToHttp: () => ({
          getRequest: () => ({ headers: {} }),
        }),
      } as any;

      await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    });

    it('should_reject_header_without_bearer_scheme', async () => {
      const context = {
        switchToHttp: () => ({
          getRequest: () => ({ headers: { authorization: 'Basic abc' } }),
        }),
      } as any;

      await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    });

    it('should_authenticate_agent_token_with_at_prefix', async () => {
      const mockPayload = {
        agentId: 'test-agent-id',
        agentName: 'Test Agent',
        role: 'worker_agent',
      };

      jest.spyOn(apiTokenService, 'validateApiTokenCached').mockResolvedValue(mockPayload);
      jest.spyOn(jwtService, 'sign').mockReturnValue('mock-jwt-token');

      const request: any = {
        headers: { authorization: 'Bearer at_abcd1234_testsecret' },
      };
      const context = {
        switchToHttp: () => ({ getRequest: () => request }),
      } as any;

      const result = await guard.canActivate(context);
      expect(result).toBe(true);
      expect(request.user).toEqual({
        id: 'test-agent-id',
        name: 'Test Agent',
        role: 'worker_agent',
      });
      expect(request.jwtToken).toBe('mock-jwt-token');
    });

    it('should_reject_invalid_agent_token', async () => {
      jest.spyOn(apiTokenService, 'validateApiTokenCached').mockResolvedValue(null);

      const context = {
        switchToHttp: () => ({
          getRequest: () => ({
            headers: { authorization: 'Bearer at_bad0000_invalid' },
          }),
        }),
      } as any;

      await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    });

    it('should_reject_user_jwt_with_401_strict_single_mode', async () => {
      // Sprint 2 ADR-002收严: 用户JWT打agent面=401(TC-AUTH-015/intruder-write P1)
      jest.spyOn(jwtService, 'verify').mockReturnValue({ sub: 'user-uuid-1', role: 'user' });
      const ctx = createCtx('Bearer some-user-jwt');
      await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    });

    it('should_authenticate_agent_access_shaped_jwt', async () => {
      jest.spyOn(jwtService, 'verify').mockReturnValue({
        sub: 'agent:uuid-9', agentName: 'J', role: 'worker_agent', type: 'agent_access',
      });
      const ctx = createCtx('Bearer short-lived-agent-jwt');
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(ctx.request.user.id).toBe('uuid-9');
    });

    it('should_pass_agent_shaped_jwt_even_without_type_field', async () => {
      // 规范字面OR语义: sub='agent:<id>'形即可入面(type可选)
      jest
        .spyOn(jwtService, 'verify')
        .mockReturnValue({ sub: 'agent:uuid-9', agentName: 'J', role: 'worker_agent' });
      const ctx = createCtx('Bearer some.jwt.token');
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(ctx.request.user).toEqual({ id: 'uuid-9', name: 'J', role: 'worker_agent' });
    });

    it('should_reject_invalid_jwt_token', async () => {
      jest.spyOn(jwtService, 'verify').mockImplementation(() => {
        throw new Error('jwt expired');
      });

      const context = {
        switchToHttp: () => ({
          getRequest: () => ({
            headers: { authorization: 'Bearer bad.jwt.token' },
          }),
        }),
      } as any;

      await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
    });
  });
});
