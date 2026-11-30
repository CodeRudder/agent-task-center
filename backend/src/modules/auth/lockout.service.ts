import { HttpException, Injectable, Logger } from '@nestjs/common';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';

/**
 * 账号锁定 (Architect v1终裁三硬条件落地; 设计: docs/design/v1.1.3-lockout-design.md)
 *
 * 裁决参数: 仅用户面 / 混合解锁(自动30m+admin手解锁) / N=5,W=15m,L=30m(env可调) / username+IP域
 *
 * 硬条件①防枚举对称性: 提交的username一律计数入同键域(无论用户存在与否),
 *   锁定行为对存在/不存在完全一致 — 423/同型报文才真正防枚举
 * 硬条件②固定窗: EXPIRE仅当INCR返回1时设置(勿滑动窗)
 * 硬条件③admin手解锁留审计trail(who/when/whom)
 * fail-open: Redis异常放行+WARN(lockout是纵深一层非唯一防线)
 */
const MAX_FAILS = Number(process.env.LOCKOUT_MAX_FAILS || 5);
const WINDOW_SEC = Number(process.env.LOCKOUT_WINDOW_MIN || 15) * 60;
const DURATION_SEC = Number(process.env.LOCKOUT_DURATION_MIN || 30) * 60;
const GENERIC_MSG = 'Invalid credentials'; // 与坏密码同型, 防枚举(状态码423区分给合法用户自察)

const failKey = (email: string, ip: string) => `lockout:fail:user:${email.toLowerCase()}:${ip}`;
const lockKey = (email: string) => `lockout:lock:user:${email.toLowerCase()}`;

@Injectable()
export class LockoutService {
  private readonly logger = new Logger(LockoutService.name);

  constructor(@InjectRedis() private readonly redis: Redis) {}

  /** 登录前置: 锁定期内直接423(同型报文) */
  async assertNotLocked(email: string, ip: string): Promise<void> {
    try {
      const locked = await this.redis.get(lockKey(email));
      if (locked) {
        this.logger.warn(`locked credential attempt: ${email.toLowerCase()} ip=${ip}`);
        throw new HttpException(GENERIC_MSG, 423);
      }
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.logger.warn(`lockout check fail-open: ${(e as Error).message}`);
    }
  }

  /** 失败计数: 一律计数(硬条件①对称性); INCR返回1时设EXPIRE(硬条件②固定窗); 达N设锁键 */
  async recordFailure(email: string, ip: string): Promise<void> {
    try {
      const key = failKey(email, ip);
      const count = await this.redis.incr(key);
      if (count === 1) await this.redis.expire(key, WINDOW_SEC);
      if (count >= MAX_FAILS) {
        await this.redis.set(lockKey(email), '1', 'EX', DURATION_SEC);
        await this.redis.del(key);
        this.logger.warn(`lockout engaged: ${email.toLowerCase()} ip=${ip} fails=${count}`);
      }
    } catch (e) {
      this.logger.warn(`lockout record fail-open: ${(e as Error).message}`);
    }
  }

  /** 成功登录清零 */
  async clearFailures(email: string, ip: string): Promise<void> {
    try {
      await this.redis.del(failKey(email, ip));
    } catch (e) {
      this.logger.warn(`lockout clear fail-open: ${(e as Error).message}`);
    }
  }

  /** 管理面: 预览(只读) */
  async preview(email: string): Promise<{ locked: boolean; ttlSec: number | null }> {
    const locked = await this.redis.get(lockKey(email));
    const ttl = locked ? await this.redis.ttl(lockKey(email)) : null;
    return { locked: !!locked, ttlSec: ttl && ttl > 0 ? ttl : null };
  }

  /** 硬条件③: admin手解锁+审计trail(who/when/whom) */
  async adminUnlock(email: string, operator: string): Promise<boolean> {
    const removed = await this.redis.del(lockKey(email));
    this.logger.warn(
      `LOCKOUT_AUDIT action=manual-unlock operator=${operator} target=${email.toLowerCase()} at=${new Date().toISOString()} removed=${removed}`,
    );
    return removed > 0;
  }
}
