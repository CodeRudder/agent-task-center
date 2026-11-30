import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Not, IsNull, Repository } from 'typeorm';
import { Agent } from '../entities/agent.entity';
import { InjectRedis } from '@nestjs-modules/ioredis';
import { Optional } from '@nestjs/common';
import Redis from 'ioredis';
import { createHash } from 'crypto';

/**
 * V5 Sprint 2 P1: Token到期清扫 (PRD §4.1.1 生命周期闭环)
 * 每30min: 过期token哈希清空 + 缓存DEL (守卫的日期校验是第一道, 本扫清尾)
 */
@Injectable()
export class TokenExpirySweeperService {
  private readonly logger = new Logger(TokenExpirySweeperService.name);

  constructor(
    @InjectRepository(Agent)
    private readonly agentRepo: Repository<Agent>,
    @Optional() @InjectRedis() private readonly redis: Redis | null,
  ) {}

  @Cron(CronExpression.EVERY_30_MINUTES)
  async sweep(): Promise<void> {
    const expired = await this.agentRepo.find({
      where: { apiTokenExpiresAt: Not(IsNull()), apiTokenHash: Not(IsNull()) as any },
    });
    const now = Date.now();
    let n = 0;
    for (const agent of expired) {
      if (agent.apiTokenExpiresAt && agent.apiTokenExpiresAt.getTime() <= now && agent.apiTokenHash) {
        const hash = agent.apiTokenHash;
        agent.apiTokenHash = null;
        agent.apiTokenExpiresAt = null;
        await this.agentRepo.save(agent);
        if (this.redis) {
          await this.redis.del(`v5:agent_token:${hash}`).catch(() => undefined);
        }
        n++;
      }
    }
    if (n > 0) this.logger.log(`swept ${n} expired token(s)`);
  }
}
