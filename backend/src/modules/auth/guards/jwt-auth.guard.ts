import { Injectable, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';

const AGENT_TOKEN_PREFIX = 'at_';

/**
 * 全局JWT认证守卫
 * - @Public路由跳过
 * - V5: Agent Token（at_前缀）是有效凭证类型但不属于用户平面，
 *   返回403（非401），杜绝在管理面误用/探测Agent凭证
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const authHeader: string | undefined = request.headers?.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined;

    if (token && token.startsWith(AGENT_TOKEN_PREFIX)) {
      throw new ForbiddenException('Agent tokens are not valid on user endpoints');
    }

    return super.canActivate(context);
  }
}
