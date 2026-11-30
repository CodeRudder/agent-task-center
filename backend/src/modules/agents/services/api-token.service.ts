import { Injectable, Optional, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';
import { Agent } from '../entities/agent.entity';
import { createHash, randomBytes } from 'crypto';

export interface ApiTokenPayload {
  agentId: string;
  agentName: string;
  role: string;
}

export interface GeneratedApiToken {
  /** 明文Token，格式 at_<keyId 8位>_<secret 32字节Base64URL>，仅此一次展示 */
  token: string;
  /** keyId，用于展示与溯源 */
  keyId: string;
  expiresAt: Date | null;
}

const TOKEN_PREFIX = 'at_';
const CACHE_PREFIX = 'v5:agent_token:';
/** 认证缓存TTL（秒），ADR-002要求60-120s，默认90 */
const CACHE_TTL_SECONDS = Number(process.env.TOKEN_CACHE_TTL_SECONDS || 90);
/** last_used_at 节流：距上次写入≥5分钟 或 累计≥50次请求时才落库 */
const LAST_USED_MIN_INTERVAL_MS = 5 * 60 * 1000;
const LAST_USED_MAX_REQUESTS = 50;

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * V5 Agent API Token 服务
 * Sprint 1 (ADR-002): at_格式 / SHA-256哈希存储 / 唯一索引O(1) / 撤销重生成立即失效
 * Sprint 2: Redis认证缓存（TTL 90s，撤销/重生成主动DEL）+ last_used_at节流写入
 */
@Injectable()
export class ApiTokenService {
  /** agentId -> { lastWriteMs, count }，节流计数（进程内存，重启归零不影响正确性） */
  private lastUsedTracker = new Map<string, { lastWriteMs: number; count: number }>();

  constructor(
    @InjectRepository(Agent)
    private agentRepository: Repository<Agent>,
    /** 可选注入：未注册RedisModule时自动降级为直查DB */
    @Optional()
    @InjectRedis()
    private readonly redis: Redis | null,
  ) {}

  /**
   * 生成API Token（明文仅返回一次，服务端只保留SHA-256哈希）
   */
  async generateApiToken(agentId: string, expiresInDays?: number): Promise<GeneratedApiToken> {
    const agent = await this.agentRepository.findOne({ where: { id: agentId } });
    if (!agent) {
      throw new NotFoundException('Agent not found');
    }

    // keyId: 6字节 -> 8字符Base64URL
    const keyId = randomBytes(6).toString('base64url');
    // secret: 32字节 -> 43字符Base64URL（高熵）
    const secret = randomBytes(32).toString('base64url');
    const token = `${TOKEN_PREFIX}${keyId}_${secret}`;

    // 防御性清理：直调generate覆盖旧hash时，同步DEL旧缓存（Architect Review P3）
    await this.evictTokenCache(agent.apiTokenHash);

    agent.apiTokenHash = sha256Hex(token);
    agent.tokenKeyId = keyId;
    agent.apiTokenExpiresAt =
      expiresInDays === undefined
        ? null // Architect裁定: undefined=永久( expiresAt=null, Sweeper按NOT NULL守卫不会清扫 )
        : expiresInDays > 0
          ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
          : null; // 0 = 永不过期

    await this.agentRepository.save(agent);

    return { token, keyId, expiresAt: agent.apiTokenExpiresAt };
  }

  /**
   * 验证API Token（带Redis缓存，Sprint 2）
   * 命中: O(1)缓存读取，零DB开销；未命中: 唯一索引O(1)查找后回填缓存
   * Redis不可用时自动降级为DB直查
   */
  async validateApiTokenCached(apiToken: string): Promise<ApiTokenPayload | null> {
    const hash = sha256Hex(apiToken);
    const cacheKey = `${CACHE_PREFIX}${hash}`;

    // 1. 读缓存
    try {
      const cached = this.redis ? await this.redis.get(cacheKey) : null;
      if (cached) {
        return JSON.parse(cached) as ApiTokenPayload;
      }
    } catch {
      // Redis异常降级，不阻断认证
    }

    // 2. DB校验（SHA-256 + 唯一索引O(1)）
    const payload = await this.validateApiToken(apiToken);
    if (!payload) {
      return null;
    }

    // 3. 回填缓存
    try {
      if (this.redis) {
        await this.redis.setex(cacheKey, CACHE_TTL_SECONDS, JSON.stringify(payload));
      }
    } catch {
      // 写缓存失败不影响认证结果
    }

    return payload;
  }

  /**
   * 验证API Token：SHA-256 -> 唯一索引O(1)查找 -> 过期检查（无缓存，直查DB）
   */
  async validateApiToken(apiToken: string): Promise<ApiTokenPayload | null> {
    if (!apiToken || !apiToken.startsWith(TOKEN_PREFIX)) {
      return null;
    }

    const agent = await this.agentRepository.findOne({
      where: { apiTokenHash: sha256Hex(apiToken) },
    });

    if (!agent) {
      return null;
    }

    // 可选过期检查
    if (agent.apiTokenExpiresAt && agent.apiTokenExpiresAt.getTime() <= Date.now()) {
      return null;
    }

    // last_used_at 节流写入（≥5分钟间隔 或 ≥50次请求）
    this.touchLastUsed(agent.id);

    return {
      agentId: agent.id,
      agentName: agent.name,
      role: agent.role,
    };
  }

  /**
   * 撤销API Token（删除记录 + 主动DEL缓存，立即失效）
   */
  async revokeApiToken(agentId: string): Promise<void> {
    const agent = await this.agentRepository.findOne({ where: { id: agentId } });
    if (!agent) {
      throw new NotFoundException('Agent not found');
    }

    const oldHash = agent.apiTokenHash;
    agent.apiTokenHash = null;
    agent.tokenKeyId = null;
    agent.apiTokenExpiresAt = null;

    await this.agentRepository.save(agent);
    await this.evictTokenCache(oldHash);
  }

  /**
   * 重新生成API Token（旧Token立即失效）
   */
  async regenerateApiToken(agentId: string, expiresInDays?: number): Promise<GeneratedApiToken> {
    await this.revokeApiToken(agentId);
    return this.generateApiToken(agentId, expiresInDays);
  }

  /** 主动DEL缓存（撤销/重生成时调用，保证立即失效） */
  private async evictTokenCache(hash: string | null): Promise<void> {
    if (!hash) return;
    try {
      if (this.redis) {
        await this.redis.del(`${CACHE_PREFIX}${hash}`);
      }
    } catch {
      // DEL失败不影响主流程；缓存TTL兜底最多90s
    }
  }

  /** 节流更新 lastApiAccessAt：每5分钟或每50次请求写一次DB */
  private touchLastUsed(agentId: string): void {
    const now = Date.now();
    const t = this.lastUsedTracker.get(agentId) ?? { lastWriteMs: 0, count: 0 };
    t.count += 1;

    const due = now - t.lastWriteMs >= LAST_USED_MIN_INTERVAL_MS || t.count >= LAST_USED_MAX_REQUESTS;
    if (!due) {
      this.lastUsedTracker.set(agentId, t);
      return;
    }

    t.lastWriteMs = now;
    t.count = 0;
    this.lastUsedTracker.set(agentId, t);

    // 异步落库，不阻塞认证主链路
    this.agentRepository
      .update(agentId, { lastApiAccessAt: new Date() })
      .catch(() => undefined);
  }
}
