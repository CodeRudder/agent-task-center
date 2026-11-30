import { Injectable, CanActivate, ExecutionContext, HttpException, Optional } from '@nestjs/common';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';

/**
 * V5 Sprint 2②: Agent API 读写分离限流 (PRD §5.1)
 * - 读（GET/HEAD）: 30次/分钟；写（POST/PATCH/PUT/DELETE）: 10次/分钟
 * - 按Agent身份（request.user.id）计数，无身份时按IP
 * - 固定窗口60s，Redis计数；Redis不可用时fail-open（放行）
 * - 超限返回429 + Retry-After
 */
@Injectable()
export class AgentRateLimitGuard implements CanActivate {
  private readonly readLimit: number;
  private readonly writeLimit: number;
  private readonly uploadLimit: number;
  private readonly windowSeconds = 60;

  constructor(
    @Optional()
    @InjectRedis()
    private readonly redis: Redis | null,
  ) {
    this.readLimit = Number(process.env.AGENT_RATE_LIMIT_READ || 30);
    this.writeLimit = Number(process.env.AGENT_RATE_LIMIT_WRITE || 10);
    this.uploadLimit = Number(process.env.AGENT_RATE_LIMIT_UPLOAD || 5);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (!this.redis) {
      return true; // 降级：无Redis不限流
    }

    const request = context.switchToHttp().getRequest();
    const method: string = (request.method || 'GET').toUpperCase();
    const path: string = request?.path || request?.url || '';
    const isRead = method === 'GET' || method === 'HEAD';
    // 上传独立桶5/min (PRD §3.4, PM裁定): multipart POST不占写桶
    const isUpload = method === 'POST' && /\/attachments\/?$/.test(path);
    const bucket = isUpload ? 'upload' : isRead ? 'read' : 'write';
    const limit = isUpload ? this.uploadLimit : isRead ? this.readLimit : this.writeLimit;

    const identity = request?.user?.id
      ? `agent:${request.user.id}`
      : `ip:${request.ip || 'unknown'}`;
    const key = `v5:rl:${bucket}:${identity}`;

    let count: number;
    try {
      count = await this.redis.incr(key);
      if (count === 1) {
        await this.redis.expire(key, this.windowSeconds);
      }
    } catch {
      return true; // Redis异常fail-open
    }

    if (count > limit) {
      const ttl = await this.redis.ttl(key).catch(() => this.windowSeconds);
      const response = context.switchToHttp().getResponse();
      response.setHeader('Retry-After', Math.max(1, ttl));
      throw new HttpException(
        `Rate limit exceeded: ${limit} ${bucket} requests per minute`,
        429,
      );
    }

    request.rateLimitRemaining = Math.max(0, limit - count);
    return true;
  }
}
