import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, Like } from 'typeorm';
import { Task, TaskStatus } from './entities/task.entity';
import { CreateTaskDto, UpdateTaskDto, UpdateProgressDto, UpdateTaskStatusDto, GetStatusHistoriesQuery } from './dto/task.dto';
import { StatusHistoriesResponse } from './dto/update-task-status.dto';
import { TaskStatusHistory } from './entities/task-status-history.entity';

@Injectable()
export class TaskService {
  constructor(
    @InjectRepository(Task)
    private taskRepository: Repository<Task>,
    private dataSource: DataSource,
  ) {}

  /**
   * 指派引用完整性校验 (Architect裁定C方案, 勘察: docs/design/v1.1.2-assignee-fk-investigation.md)
   * assignee_id双语义现役(agent/user), 无DB级FK(TD-001) — 服务层堵死悬空引用:
   * 非空assigneeId必须命中agents或users任一PK, 否则400。默认自指派路径天然命中。
   */
  private async assertAssigneeExists(assigneeId: string | null | undefined): Promise<void> {
    if (!assigneeId) return;
    const rows: Array<{ ok: boolean }> = await this.dataSource.query(
      'SELECT (EXISTS(SELECT 1 FROM agents WHERE id = $1) OR EXISTS(SELECT 1 FROM users WHERE id = $1)) AS ok',
      [assigneeId],
    );
    if (!rows[0]?.ok) {
      throw new BadRequestException(`assigneeId '${assigneeId}' 不存在于 agents 或 users`);
    }
  }

  async create(createTaskDto: CreateTaskDto, userId: string): Promise<Task> {
    const finalAssigneeId = createTaskDto.assigneeId || userId;
    await this.assertAssigneeExists(finalAssigneeId);

    const task = this.taskRepository.create({
      ...createTaskDto,
      creatorId: userId,
      assigneeId: finalAssigneeId,
      dueDate: createTaskDto.dueDate ? new Date(createTaskDto.dueDate) : undefined,
    });

    return this.taskRepository.save(task);
  }

  async findAll(options: {
    status?: TaskStatus;
    assigneeId?: string;
    search?: string; // 搜索参数
    page?: number;
    pageSize?: number;
    since?: string; // Phase 1: 增量查询 - 只返回指定时间后更新的任务
  }): Promise<{ items: Task[]; total: number }> {
    const { status, assigneeId, search, page = 1, pageSize = 10, since } = options;

    const queryBuilder = this.taskRepository
      .createQueryBuilder('task')
      .leftJoinAndSelect('task.assignee', 'assignee')
      .where('task.deletedAt IS NULL');

    if (status) {
      queryBuilder.andWhere('task.status = :status', { status });
    }

    if (assigneeId) {
      queryBuilder.andWhere('task.assigneeId = :assigneeId', { assigneeId });
    }

    // 搜索功能：支持中英文模糊搜索
    if (search) {
      queryBuilder.andWhere(
        '(task.title ILIKE :search OR task.description ILIKE :search)',
        { search: `%${search}%` }
      );
    }

    // Phase 1: 增量查询 - 只返回指定时间后更新的任务
    if (since) {
      const sinceDate = new Date(since);
      if (!isNaN(sinceDate.getTime())) {
        queryBuilder.andWhere('task.updatedAt > :since', { since: sinceDate });
      }
    }

    queryBuilder
      .orderBy('task.createdAt', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);

    const [items, total] = await queryBuilder.getManyAndCount();

    return { items, total };
  }

  async findOne(id: string): Promise<Task> {
    const task = await this.taskRepository.findOne({
      where: { id },
      relations: ['assignee', 'creator'],
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    return task;
  }

  async update(id: string, updateTaskDto: UpdateTaskDto, userId?: string): Promise<Task> {
    const task = await this.findOne(id);

    // 显式改派校验 (null=取消指派, 放行); 详见assertAssigneeExists
    if (updateTaskDto.assigneeId !== undefined && updateTaskDto.assigneeId !== null) {
      await this.assertAssigneeExists(updateTaskDto.assigneeId);
    }

    // Permission check: only creator or assignee can update
    if (userId && task.creatorId !== userId && task.assigneeId !== userId) {
      throw new BadRequestException('You do not have permission to update this task');
    }

    // Optimistic locking
    const updateData: any = { ...updateTaskDto };
    if (updateTaskDto.dueDate) {
      updateData.dueDate = new Date(updateTaskDto.dueDate);
    }

    const result = await this.taskRepository.update(id, updateData);

    if (result.affected === 0) {
      throw new BadRequestException('Task update failed - version conflict');
    }

    return this.findOne(id);
  }

  async updateProgress(
    id: string,
    updateProgressDto: UpdateProgressDto,
  ): Promise<Task> {
    const { progress } = updateProgressDto;

    // Use transaction for atomic update
    return this.dataSource.transaction(async (manager) => {
      const task = await manager.findOne(Task, { where: { id } });

      if (!task) {
        throw new NotFoundException('Task not found');
      }

      task.progress = progress;

      // Auto-update status based on progress
      if (progress === 100) {
        task.status = TaskStatus.DONE;
      } else if (progress > 0) {
        task.status = TaskStatus.IN_PROGRESS;
      }

      return manager.save(task);
    });
  }

  async updateStatus(
    id: string,
    updateTaskStatusDto: UpdateTaskStatusDto,
    userId?: string,
    changedByType: 'user' | 'agent' = 'user',
  ): Promise<Task> {
    const { status, reason } = updateTaskStatusDto;

    // Use transaction for atomic update and history
    return this.dataSource.transaction(async (manager) => {
      const task = await manager.findOne(Task, { where: { id } });

      if (!task) {
        throw new NotFoundException('Task not found');
      }

      // Store old status
      const oldStatus = task.status;

      // Update task status
      task.status = status;

      // Update status-related fields
      if (status === TaskStatus.IN_PROGRESS && !task.startedAt) {
        task.startedAt = new Date();
      }

      if (status === TaskStatus.BLOCKED) {
        task.blockedAt = new Date();
        task.blockReason = reason || 'No reason provided';
      }

      if (status === TaskStatus.DONE) {
        task.blockedAt = null;
        task.blockReason = null;
      }

      if (status !== TaskStatus.BLOCKED) {
        task.blockedAt = null;
        task.blockReason = null;
      }

      // Save task
      const savedTask = await manager.save(task);

      // Create status history
      const statusHistory = manager.create(TaskStatusHistory, {
        taskId: id,
        oldStatus,
        newStatus: status,
        changedBy: changedByType,
        reason,
        changerId: userId || task.assigneeId,
        changerName: changedByType === 'agent' ? 'Agent' : 'User',
      });

      await manager.save(statusHistory);

      return savedTask;
    });
  }

  async getStatusHistories(
    id: string,
    page: number = 1,
    limit: number = 20,
  ): Promise<StatusHistoriesResponse> {
    const [items, total] = await this.dataSource
      .getRepository(TaskStatusHistory)
      .createQueryBuilder('history')
      .where('history.taskId = :taskId', { taskId: id })
      .orderBy('history.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    const historyItems = items.map((item) => ({
      id: item.id,
      oldStatus: item.oldStatus,
      newStatus: item.newStatus,
      changedBy: item.changedBy,
      changedByType: item.changedByType,
      reason: item.reason,
      changedAt: item.createdAt.toISOString(),
      changerName: item.changerName,
      changerId: item.changerId,
    }));

    return {
      items: historyItems,
      total,
      page,
      limit,
    };
  }

  async remove(id: string): Promise<void> {
    const task = await this.findOne(id);
    await this.taskRepository.softDelete(id);
  }
}
