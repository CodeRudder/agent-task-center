import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  OneToMany,
  ManyToMany,
  JoinColumn,
  JoinTable,
  VersionColumn,
  Index,
} from 'typeorm';
import { User } from '../../user/entities/user.entity';
import { Comment } from '../../comment/entities/comment.entity';
import { Subtask } from './subtask.entity';
import { TaskDependency } from './task-dependency.entity';
import { TaskStatusHistory } from './task-status-history.entity';
import { Tag } from '../../tag/entities/tag.entity';
import { Category } from '../../category/entities/category.entity';
import { Project } from '../../project/entities/project.entity';

export enum TaskStatus {
  TODO = 'todo',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
}
// BUG-2026-12-09-01 (P1): V4→V5 三态收敛（V5.0-UI-spec L26/L147，PM 2026-11-30终版）。
// done→completed 重命名、review 删除、blocked 删除（backlog 未启用零数据）；
// accepted/rejected 本就不在枚举内（拆独立字段口径）。存量数据映射见迁移
// 1796763200000-Bug2026120901TaskStatus3State.ts（映射方案已报PM批准后执行）。

export enum TaskPriority {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  URGENT = 'urgent',
}

@Entity('tasks')
@Index(['assigneeId'])
@Index(['creatorId'])
@Index(['status'])
@Index(['priority'])
@Index(['parentId'])
@Index(['dueDate'])
@Index(['deletedAt'])
@Index(['updatedAt']) // Phase 1: 增量查询机制需要
@Index(['assigneeId', 'updatedAt']) // Phase 1: 组合索引，优化增量查询
@Index(['projectId']) // V5.4: 项目管理需要
export class Task {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  title: string;

  @Column({ type: 'text', nullable: true })
  description: string;

  @Column({
    type: 'enum',
    enum: TaskStatus,
    enumName: 'tasks_status_enum',
    default: TaskStatus.TODO,
  })
  status: TaskStatus;

  @Column({
    type: 'enum',
    enum: TaskPriority,
    enumName: 'tasks_priority_enum',
    default: TaskPriority.MEDIUM,
  })
  priority: TaskPriority;

  @Column({ name: 'progress', type: 'int', default: 0 })
  progress: number;

  @Column({ name: 'due_date', type: 'timestamp', nullable: true })
  dueDate: Date | null;

  // BUG-2026-12-09-01 P3 (PM 06:00裁决): 进入completed态的完成时间钉点
  // （FE BUG-05 completed灰字完成时间数据源）。写点：/status流转入completed、
  // updateProgress进度=100自动完成；离开completed态（updateProgress回退）清空。
  // 历史迁移行（原done）审计表无completed流转记录，completed_at为null=已知限制。
  @Column({ name: 'completed_at', type: 'timestamp', nullable: true })
  completedAt: Date | null;

  @Column({ name: 'assignee_id', nullable: true })
  assigneeId: string | null;

  @ManyToOne(() => User, (user) => user.tasks)
  @JoinColumn({ name: 'assignee_id' })
  assignee: User;

  // 任务创建者（DB列 creator_id，Agent创建时记录Agent ID; TD-001: FK已删除,完整性在服务层）
  @Column({ name: 'creator_id' })
  creatorId: string;

  @OneToMany(() => Comment, (comment) => comment.task)
  comments: Comment[];

  @OneToMany(() => Subtask, (subtask) => subtask.task, { cascade: true })
  subtasks: Subtask[];

  @OneToMany(() => TaskDependency, (dep) => dep.task, { cascade: true })
  dependencies: TaskDependency[];

  @OneToMany(() => TaskStatusHistory, (history) => history.task)
  statusHistories: TaskStatusHistory[];

  @ManyToMany(() => Tag, (tag) => tag.tasks)
  @JoinTable({
    name: 'task_tags',
    joinColumn: { name: 'task_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'tag_id', referencedColumnName: 'id' },
  })
  tags: Tag[];

  @ManyToMany(() => Category, (category) => category.tasks)
  @JoinTable({
    name: 'task_categories',
    joinColumn: { name: 'task_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'category_id', referencedColumnName: 'id' },
  })
  categories: Category[];

  @Column({ name: 'parent_id', nullable: true })
  parentId: string | null;

  @ManyToOne(() => Task, (task) => task.subtasks)
  @JoinColumn({ name: 'parent_id' })
  parent: Task;

  @OneToMany(() => Task, (task) => task.parent)
  subtasksAsParent: Task[];

  @Column({ name: 'project_id', nullable: true })
  projectId: string | null;

  @ManyToOne(() => Project, (project) => project.tasks)
  @JoinColumn({ name: 'project_id' })
  project: Project;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, any> | null;

  @Column({ name: 'template_id', type: 'varchar', nullable: true })
  templateId: string | null;

  @Column({ name: 'started_at', type: 'timestamp', nullable: true })
  startedAt: Date | null;

  @Column({ name: 'blocked_at', type: 'timestamp', nullable: true })
  blockedAt: Date | null;

  @Column({ name: 'block_reason', type: 'text', nullable: true })
  blockReason: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at' })
  deletedAt: Date;

  @VersionColumn()
  version: number;
}
