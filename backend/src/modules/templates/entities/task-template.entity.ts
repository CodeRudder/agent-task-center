import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from '../../user/entities/user.entity';
import { TaskPriority } from '../../task/entities/task.entity';

export enum TemplateCategory {
  DEVELOPMENT = 'development',
  DESIGN = 'design',
  MARKETING = 'marketing',
  OPERATIONS = 'operations',
  GENERAL = 'general',
}

// TaskPriority imported from task.entity.ts

@Entity('task_templates')
export class TaskTemplate {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  @Index()
  name: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({
    type: 'varchar',
    default: TemplateCategory.GENERAL,
  })
  @Index()
  category: TemplateCategory;

  @Column({
    type: 'varchar',
    default: TaskPriority.MEDIUM,
    name: 'default_priority', // TD-007实体同文
  })
  defaultPriority: TaskPriority;

  @Column({ type: 'text', nullable: true, name: 'default_title' }) // TD-007实体同文
  defaultTitle: string;

  @Column({ type: 'text', nullable: true, name: 'default_description' }) // TD-007实体同文
  defaultDescription: string;

  @Column({ type: 'jsonb', nullable: true, name: 'default_metadata' }) // TD-007实体同文
  defaultMetadata: Record<string, any>;

  @Column({ type: 'jsonb', nullable: true })
  tags: string[];

  @Column({ type: 'int', default: 0, name: 'estimated_minutes' }) // TD-007实体同文
  estimatedMinutes: number;

  @Column({ type: 'int', default: 0, name: 'usage_count' }) // TD-007实体同文
  usageCount: number;

  @Column({ default: true, name: 'is_active' }) // TD-007实体同文
  isActive: boolean;

  @Column({ name: 'created_by' })
  @Index()
  createdById: string;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'created_by' })
  createdBy: User;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at' })
  deletedAt: Date;
}
