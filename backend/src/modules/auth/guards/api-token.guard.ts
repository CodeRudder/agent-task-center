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
 * V5 Sprint 1 (ADR-002): 双通道认证守卫
 * - Agent API Token（at_ 前缀）: SHA-256哈希 + 唯一索引O(1)校验
 * - 用户JWT: 原有JWT校验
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

    // 用户JWT认证
    try {
      const payload = this.jwtService.verify(token);
      request.user = {
        id: payload.sub.startsWith('agent:')
          ? payload.sub.replace('agent:', '')
          : payload.sub,
        name: payload.agentName,
        role: payload.role,
      };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid JWT token');
    }
  }
}
