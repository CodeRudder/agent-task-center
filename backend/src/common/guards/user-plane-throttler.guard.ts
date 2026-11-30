import { Injectable, ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * 全局限流仅作用于用户/管理平面 (QA BUG-V5-03关联发现)。
 * Agent API平面 (/api/v1/agent/*) 由 AgentRateLimitGuard 独立限流
 * (读30/写10每分钟, PRD §5.1)——全局10/min会把它盖成10, 读30永远达不到。
 *
 * 匹配用 req.path (Express已剥查询串, 防止 ?x=/api/v1/agent/ 绕过——Architect预审):
 * - 精确前缀 /api/v1/agent 与 /api/v1/agent/ 命中agent-api平面
 * - /api/v1/agents (复数, 管理面) 不豁免, 仍走全局限流
 */
@Injectable()
export class UserPlaneThrottlerGuard extends ThrottlerGuard {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const path: string = req?.path || '';
    if (path === '/api/v1/agent' || path.startsWith('/api/v1/agent/')) {
      return true; // agent-api平面跳过全局限流
    }
    return super.canActivate(context);
  }
}
