import { Expose } from 'class-transformer';
import { Agent, AgentStatus } from '../entities/agent.entity';

/**
 * v1.0.11批①: 通知sender投影（agent域）— V108-03六字段白名单同形口径
 *
 * notifications list/详情返回 sender 对象（PM开工令2026-12-04 19:51）：
 *   {id, username, displayName, role, avatarUrl, isActive}
 *
 * agent域字段映射（Agent实体与User异构, 缺失面诚实置空）：
 * - username/displayName ← name（FE展示位同一消费）
 * - avatarUrl ← null（Agent实体无头像面）
 * - isActive ← status∈{ONLINE,BUSY}（软删agent关系连接即滤除, 不出投影）
 *
 * 白名单纪律：仅六字段出参，token哈希/统计/时间戳面零投放（V108-03键集纪律层）。
 */
export class AgentSummaryDto {
  @Expose() id!: string;
  @Expose() username!: string;
  @Expose() displayName!: string;
  @Expose() avatarUrl!: string | null;
  @Expose() role!: string;
  @Expose() isActive!: boolean;
}

/** Agent 实体 → 六字段同形投影（null 透传, sender可空语义不变） */
export function toAgentSummary(agent: Agent | null | undefined): AgentSummaryDto | null {
  if (!agent) return null;
  return {
    id: agent.id,
    username: agent.name,
    displayName: agent.name,
    avatarUrl: null,
    role: agent.role,
    isActive: agent.status === AgentStatus.ONLINE || agent.status === AgentStatus.BUSY,
  };
}
