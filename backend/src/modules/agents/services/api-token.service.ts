import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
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
const KEY_ID_LENGTH = 8;
const SECRET_BYTES = 32;
/** 默认有效期1年；可通过 expiresInDays 自定义，传0表示永不过期 */
const DEFAULT_EXPIRY_DAYS = 365;

function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

function base64url(buf: Buffer): string {
  return buf.toString('base64url');
}

/**
 * V5 Sprint 1 (ADR-002): API Token 服务
 * - 格式: at_<keyId 8位>_<secret 32字节Base64URL>
 * - 存储: 仅存SHA-256哈希（高熵秘密不依赖慢哈希，bcrypt仅用于人类密码），不存明文
 * - 校验: SHA-256哈希 + 唯一索引O(1)查找（目标 <5ms）
 * - 撤销/重生成: 删除记录即立即失效（Redis缓存为Sprint 2范围，届时撤销需主动DEL）
 */
@Injectable()
export class ApiTokenService {
  constructor(
    @InjectRepository(Agent)
    private agentRepository: Repository<Agent>,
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
    const keyId = base64url(randomBytes(6));
    // secret: 32字节 -> 43字符Base64URL（高熵）
    const secret = base64url(randomBytes(SECRET_BYTES));
    const token = `${TOKEN_PREFIX}${keyId}_${secret}`;

    agent.apiTokenHash = sha256Hex(token);
    agent.tokenKeyId = keyId;
    agent.apiTokenExpiresAt =
      expiresInDays === undefined
        ? new Date(Date.now() + DEFAULT_EXPIRY_DAYS * 24 * 60 * 60 * 1000)
        : expiresInDays > 0
          ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
          : null; // 0 = 永不过期

    await this.agentRepository.save(agent);

    return { token, keyId, expiresAt: agent.apiTokenExpiresAt };
  }

  /**
   * 验证API Token：SHA-256 -> 唯一索引O(1)查找 -> 过期检查
   */
  async validateApiToken(apiToken: string): Promise<ApiTokenPayload | null> {
    if (!apiToken || !apiToken.startsWith(TOKEN_PREFIX)) {
      return null;
    }

    // 唯一索引O(1)查找，无需扫描全表（避免bcrypt慢哈希逐行比对）
    const agent = await this.agentRepository.findOne({
      where: { apiTokenHash: sha256Hex(apiToken) },
    });

    if (!agent) {
      return null;
    }

    // 可选过期检查（token_expires_at语义，Sprint 2扩展生命周期字段）
    if (agent.apiTokenExpiresAt && agent.apiTokenExpiresAt.getTime() <= Date.now()) {
      return null;
    }

    return {
      agentId: agent.id,
      agentName: agent.name,
      role: agent.role,
    };
  }

  /**
   * 撤销API Token（删除哈希记录即立即失效）
   */
  async revokeApiToken(agentId: string): Promise<void> {
    const agent = await this.agentRepository.findOne({ where: { id: agentId } });
    if (!agent) {
      throw new NotFoundException('Agent not found');
    }

    agent.apiTokenHash = null;
    agent.tokenKeyId = null;
    agent.apiTokenExpiresAt = null;

    await this.agentRepository.save(agent);
  }

  /**
   * 重新生成API Token（旧Token立即失效）
   */
  async regenerateApiToken(agentId: string, expiresInDays?: number): Promise<GeneratedApiToken> {
    await this.revokeApiToken(agentId);
    return this.generateApiToken(agentId, expiresInDays);
  }
}
