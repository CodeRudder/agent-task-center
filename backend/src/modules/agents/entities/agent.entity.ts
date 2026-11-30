import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { AgentStats } from './agent-stats.entity';

export enum AgentStatus {
  ONLINE = 'ONLINE',
  OFFLINE = 'OFFLINE',
  BUSY = 'BUSY',
}

export enum AgentType {
  DEVELOPER = 'DEVELOPER',
  DESIGNER = 'DESIGNER',
  QA = 'QA',
  ARCHITECT = 'ARCHITECT',
  PM = 'PM',
  DEVOPS = 'DEVOPS',
}

export enum AgentRole {
  ADMIN = 'admin_agent',
  WORKER = 'worker_agent',
  READONLY = 'readonly_agent',
}

@Entity('agents')
@Index(['status'])
@Index(['type'])
export class Agent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 100 })
  name: string;

  @Column({
    type: 'enum',
    enum: AgentType,
  })
  type: AgentType;

  @Column({
    type: 'enum',
    enum: AgentStatus,
    default: AgentStatus.OFFLINE,
  })
  status: AgentStatus;

  @Column({ default: 5, name: 'max_concurrent_tasks' })
  maxConcurrentTasks: number;

  // V5: API Token相关字段
  // ADR-002：仅存SHA-256哈希（高熵秘密不依赖慢哈希），不存明文，明文仅创建时展示一次
  @Column({ length: 255, unique: true, name: 'api_token_hash', nullable: true })
  @Index()
  apiTokenHash: string | null; // 撤销/过期清扫后置null (ADR-002)

  // Token格式 at_<keyId>_<secret> 中的 keyId（8字符），用于展示与溯源
  @Column({ length: 16, unique: true, name: 'token_key_id', nullable: true })
  @Index()
  tokenKeyId: string | null;

  @Column({ type: 'timestamp', name: 'api_token_expires_at', nullable: true })
  apiTokenExpiresAt: Date | null;

  @Column({ type: 'timestamp', name: 'last_api_access_at', nullable: true })
  lastApiAccessAt: Date;

  // V5: Agent角色（用于权限控制）
  @Column({
    type: 'enum',
    enum: AgentRole,
    default: AgentRole.WORKER,
    name: 'role',
  })
  role: AgentRole;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  // V5集成(ADR-003功能面theirs): 历史统计关系
  @OneToMany(() => AgentStats, (stats) => stats.agent)
  statistics: AgentStats[];

  @DeleteDateColumn({ name: 'deleted_at' }) // 实体↔DB同文(L1 P0: DB snake, 缺name映射TypeORM默认camel)
  deletedAt: Date;
}
