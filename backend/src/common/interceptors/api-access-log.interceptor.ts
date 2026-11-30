import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Repository } from 'typeorm';
import { ApiAccessLog } from '../../modules/agents/entities/api-access-log.entity';

/**
 * V5 Sprint 2 P1: Agent API操作日志 (PRD §5.2)
 * 仅记录agent-api平面; Token永久脱敏不入库(keyId溯源走agents.token_key_id)
 */
@Injectable()
export class ApiAccessLogInterceptor implements NestInterceptor {
  constructor(
    @InjectRepository(ApiAccessLog)
    private readonly repo: Repository<ApiAccessLog>,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const req = context.switchToHttp().getRequest();
    const path: string = req?.path || req?.url || '';
    if (!path.startsWith('/api/v1/agent')) return next.handle();

    const started = Date.now();
    return next.handle().pipe(
      tap(() => {
        try {
          const res = context.switchToHttp().getResponse();
          this.repo
            .save(
              this.repo.create({
                agentId: req?.user?.id || 'anonymous',
                endpoint: path,
                method: req?.method || 'GET',
                statusCode: res?.statusCode || 200,
                responseTimeMs: Date.now() - started,
                ipAddress: req?.ip || '',
                userAgent: (req?.headers?.['user-agent'] || '').slice(0, 255),
              }),
            )
            .catch(() => undefined); // 日志失败不阻断业务
        } catch {
          // swallow
        }
      }),
    );
  }
}
