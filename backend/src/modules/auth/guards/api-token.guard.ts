import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTokenService } from '../../agents/services/api-token.service';
import { JwtService } from '@nestjs/jwt';

const AGENT_TOKEN_PREFIX = 'at_';

/**
 * V5 Sprint 2 (ADR-002收严, Architect 20:51裁定): 严格单模守卫
 * - Agent API Token（at_ 前缀）: SHA-256哈希 + 唯一索引O(1)校验
 * - agent_access短JWT（/auth/agent/token签发, m2m流）: 仅此形放行
 * - 用户JWT: 一律401 — agent平面零用户面消费者(TC-AUTH-015, intruder-write P1)
 */
@Injectable()
export class ApiTokenGuard implements CanActivate {
  constructor(
    private readonly apiTokenService: ApiTokenService,
    private readonly jwtService: JwtService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid authorization header');
    }

    const token = authHeader.substring(7);

    if (token.startsWith(AGENT_TOKEN_PREFIX)) {
      // Agent API Token认证（ADR-002）
      const payload = await this.apiTokenService.validateApiTokenCached(token);
      if (!payload) {
        throw new UnauthorizedException('Invalid API token');
      }

      // 签发短期JWT（供token交换端点使用）
      const jwtToken = this.jwtService.sign({
        sub: `agent:${payload.agentId}`,
        type: 'agent_access',
        role: payload.role,
        agentName: payload.agentName,
      });

      request.user = {
        id: payload.agentId,
        name: payload.agentName,
        role: payload.role,
      };
      request.jwtToken = jwtToken;

      return true;
    }

    // 仅agent_access形短JWT可入agent面(m2m); 用户JWT严格401 (Sprint 2收严)
    try {
      const payload = this.jwtService.verify(token);
      // Architect规范字面: agent_access形 或 sub='agent:<id>'形 即agent面身份
      if (payload?.type === 'agent_access' || payload?.sub?.startsWith('agent:')) {
        request.user = {
          id: payload.sub.startsWith('agent:') ? payload.sub.slice('agent:'.length) : payload.sub,
          name: payload.agentName,
          role: payload.role,
        };
        return true;
      }
      throw new UnauthorizedException('Agent plane requires agent token');
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Invalid JWT token');
    }
  }
}
