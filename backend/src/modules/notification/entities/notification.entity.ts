import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Agent } from '../../agents/entities/agent.entity';
import { User } from '../../user/entities/user.entity';
import { Task } from '../../task/entities/task.entity';
import { Comment } from '../../comment/entities/comment.entity';

export enum NotificationType {
  TASK_CREATED = 'task_created',
  TASK_ASSIGNED = 'task_assigned',
  TASK_COMPLETED = 'task_completed',
  TASK_UPDATED = 'task_updated',
  SYSTEM_MESSAGE = 'system_message',
  AGENT_MESSAGE = 'agent_message',
  COMMENT_ADDED = 'comment_added',
  COMMENT_MENTION = 'comment_mention',  // @提及通知
  COMMENT_REPLY = 'comment_reply',      // 评论回复通知
}

@Entity('notifications')
@Index(['recipientAgentId', 'isRead'])
@Index(['recipientUserId', 'isRead'])
@Index(['createdAt'])
export class Notification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** agent域收件（指派链等）；与recipientUserId由CK_notif_recipient_xor二选一 */
  @Column({ name: 'recipient_agent_id', nullable: true })
  recipientAgentId: string | null;

  /** 用户域收件（评论/提及/回复/任务创建完成链）；CK_notif_recipient_xor二选一 */
  @Column({ name: 'recipient_user_id', nullable: true })
  recipientUserId: string | null;

  /** agent域发件（push API）；双空=系统通知（CK_notif_sender_atmost1） */
  @Column({ name: 'sender_agent_id', nullable: true })
  senderAgentId: string | null;

  /** 用户域发件（评论链作者） */
  @Column({ name: 'sender_user_id', nullable: true })
  senderUserId: string | null;

  @Column({
    type: 'enum',
    enum: NotificationType,
    enumName: 'notifications_type_enum',
  })
  type: NotificationType;

  @Column({ type: 'varchar', length: 200 })
  title: string;

  @Column({ type: 'text', nullable: true })
  content: string | null;

  @Column({ name: 'related_task_id', nullable: true })
  relatedTaskId: string | null;

  @Column({ name: 'related_comment_id', nullable: true })
  relatedCommentId: string | null;

  @Column({ name: 'is_read', default: false })
  isRead: boolean;

  @Column({ name: 'read_at', nullable: true, type: 'timestamp' })
  readAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamp' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamp' })
  deletedAt: Date | null;

  // Relationships
  @ManyToOne(() => Agent)
  @JoinColumn({ name: 'recipient_agent_id' })
  recipient: Agent;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'recipient_user_id' })
  recipientUser: User;

  @ManyToOne(() => Agent)
  @JoinColumn({ name: 'sender_agent_id' })
  sender: Agent | null;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'sender_user_id' })
  senderUser: User | null;

  @ManyToOne(() => Task)
  @JoinColumn({ name: 'related_task_id' })
  relatedTask: Task | null;

  @ManyToOne(() => Comment)
  @JoinColumn({ name: 'related_comment_id' })
  relatedComment: Comment | null;
}
