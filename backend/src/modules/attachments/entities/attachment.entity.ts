import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Task } from '../../task/entities/task.entity';

@Entity('attachments')
@Index('idx_attachments_task_created', ['taskId', 'createdAt'])
export class Attachment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'task_id' })
  taskId: string;

  @ManyToOne(() => Task, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'task_id' })
  task: Task;

  @Column({ name: 'uploader_agent_id' })
  uploaderAgentId: string;

  @Column()
  filename: string;

  @Column({ name: 'mime_type' })
  mimeType: string;

  @Column({ name: 'size_bytes' })
  sizeBytes: number;

  @Column({ name: 'storage_path' })
  storagePath: string;

  @Column({ name: 'checksum_sha256', length: 64 })
  checksumSha256: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
