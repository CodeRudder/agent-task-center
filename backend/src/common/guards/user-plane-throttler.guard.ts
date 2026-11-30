import { Injectable, ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * 全局限流仅作用于用户/管理平面 (QA BUG-V5-03关联发现)。
 * Agent API平面 (/api/v1/agent/*) 由 AgentRateLimitGuard 独立限流
 * (读30/写10每分钟, PRD §5.1)——全局10/min会把它盖成10, 读30永远达不到。
 */
@Injectable()
export class UserPlaneThrottlerGuard extends ThrottlerGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const url: string = req?.originalUrl || req?.url || '';
    if (url.includes('/api/v1/agent/') || url.endsWith('/api/v1/agent')) {
      return true; // agent-api平面跳过全局限流
    }
    return super.canActivate(context);
  }
}
