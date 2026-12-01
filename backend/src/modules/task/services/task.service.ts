import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, DataSource } from "typeorm";
import { Task, TaskStatus } from "../entities/task.entity";
import { TaskStatusHistory, ChangedByType } from "../entities/task-status-history.entity";
import { TaskStatusMachineService } from "./task-status-machine.service";
import { canAccessTask, TaskAccessSubject } from "./task-access";
import {
  CreateTaskDto,
  UpdateTaskDto,
  UpdateProgressDto,
} from "../dto/task.dto";

@Injectable()
export class TaskService {
  constructor(
    @InjectRepository(Task)
    private taskRepository: Repository<Task>,
    @InjectRepository(TaskStatusHistory)
    private statusHistoryRepository: Repository<TaskStatusHistory>,
    private statusMachine: TaskStatusMachineService,
    private dataSource: DataSource,
  ) {}

  /**
   * 指派引用完整性校验 (Architect C方案终裁; P1穿透修复: 此文件为module/controller实际绑定正本,
   * 同名孤儿副本task/task.service.ts零引用已废 — 见QA容器考古 2026-11-30)
   * 非空assigneeId必须命中agents或users任一PK, 否则400; 默认自指派天然命中。
   */
  private async assertAssigneeExists(
    assigneeId: string | null | undefined,
  ): Promise<void> {
    if (!assigneeId) return;
    const rows: Array<{ ok: boolean }> = await this.dataSource.query(
      'SELECT (EXISTS(SELECT 1 FROM agents WHERE id = $1) OR EXISTS(SELECT 1 FROM users WHERE id = $1)) AS ok',
      [assigneeId],
    );
    if (!rows[0]?.ok) {
      throw new BadRequestException(
        `assigneeId '${assigneeId}' 不存在于 agents 或 users`,
      );
    }
  }

  async create(createTaskDto: CreateTaskDto, userId: string): Promise<Task> {
    const finalAssigneeId = createTaskDto.assigneeId || userId;
    await this.assertAssigneeExists(finalAssigneeId);

    const task = this.taskRepository.create({
      ...createTaskDto,
      creatorId: userId,
      assigneeId: finalAssigneeId,
      dueDate: createTaskDto.dueDate
        ? new Date(createTaskDto.dueDate)
        : undefined,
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
    subject?: TaskAccessSubject; // TD-003/T2: 列表过滤身份（agent面不传）
  }): Promise<{ items: Task[]; total: number }> {
    const { status, assigneeId, search, page = 1, pageSize = 10, since } = options;

    const queryBuilder = this.taskRepository
      .createQueryBuilder("task")
      .leftJoinAndSelect("task.assignee", "assignee")
      .where("task.deletedAt IS NULL");

    // TD-003/T2: 列表过滤式 — 非admin只回参与行（creator∨assignee）
    if (options.subject && options.subject.role !== "admin") {
      queryBuilder.andWhere(
        "(task.creatorId = :subjectId OR task.assigneeId = :subjectId)",
        { subjectId: options.subject.id },
      );
    }

    if (status) {
      queryBuilder.andWhere("task.status = :status", { status });
    }

    if (assigneeId) {
      queryBuilder.andWhere("task.assigneeId = :assigneeId", { assigneeId });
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
        queryBuilder.andWhere("task.updatedAt > :since", { since: sinceDate });
      }
    }


    queryBuilder
      .orderBy("task.createdAt", "DESC")
      .skip((page - 1) * pageSize)
      .take(pageSize);

    const [items, total] = await queryBuilder.getManyAndCount();

    return { items, total };
  }

  /**
   * TD-003/T2: 404-for-both 访问断言 — 非参与与不存在同响应（防枚举）。
   * 写面 remove 与子资源读路由复用。
   */
  private async assertTaskAccess(
    taskId: string,
    subject: TaskAccessSubject,
  ): Promise<void> {
    const task = await this.taskRepository.findOne({ where: { id: taskId } });
    if (
      !task ||
      !canAccessTask(subject, {
        creatorId: task.creatorId,
        assigneeId: task.assigneeId,
      })
    ) {
      throw new NotFoundException("Task not found");
    }
  }

  async findOne(id: string, subject?: TaskAccessSubject): Promise<Task> {
    const task = await this.taskRepository.findOne({
      where: { id },
      relations: ["assignee", "statusHistories", "dependencies"],
    });

    if (!task) {
      throw new NotFoundException("Task not found");
    }

    // TD-003/T2: 单条读挂闸 — 非参与与不存在同404（防枚举）; agent面不传subject, 行为不变
    if (
      subject &&
      !canAccessTask(subject, {
        creatorId: task.creatorId,
        assigneeId: task.assigneeId,
      })
    ) {
      throw new NotFoundException("Task not found");
    }

    // Calculate is_blocked_by_dependency
    let isBlockedByDependency = false;
    if (task.dependencies && task.dependencies.length > 0) {
      // Check if any blocking dependency is incomplete
      for (const dep of task.dependencies) {
        if (dep.isBlocking) {
          // Query the dependency task to check its status
          const depTask = await this.taskRepository.findOne({
            where: { id: dep.dependsOnTaskId },
            select: ['status'],
          });
          if (depTask && depTask.status !== TaskStatus.DONE) {
            isBlockedByDependency = true;
            break;
          }
        }
      }
    }

    // Add isBlockedByDependency to the response
    return {
      ...task,
      isBlockedByDependency,
    } as any;
  }

  async update(
    id: string,
    updateTaskDto: UpdateTaskDto,
    subject?: TaskAccessSubject,
  ): Promise<Task> {
    const task = await this.findOne(id);

    // TD-003/T1: 写面统一谓词(creator∨assignee∨admin) — 旧内联双轨撤除
    if (subject && !canAccessTask(subject, task)) {
      throw new ForbiddenException(
        "You do not have permission to update this task",
      );
    }

    // 显式改派校验 (null=取消指派放行) — assertAssigneeExists
    if (
      updateTaskDto.assigneeId !== undefined &&
      updateTaskDto.assigneeId !== null
    ) {
      await this.assertAssigneeExists(updateTaskDto.assigneeId);
    }

    // Defect A fix (v5-task-edit-api §8.2): repository.update() bypasses
    // @VersionColumn — concurrent edits silently overwrote each other.
    // Atomic single-statement UPDATE guarded by expectedVersion instead.
    const { expectedVersion, ...changes } = updateTaskDto as UpdateTaskDto & {
      expectedVersion: number;
    };
    const updateData: any = { ...changes };
    if (changes.dueDate) {
      updateData.dueDate = new Date(changes.dueDate);
    }
    updateData.version = expectedVersion + 1;

    const result = await this.taskRepository
      .createQueryBuilder()
      .update(Task)
      .set(updateData)
      .where("id = :id AND version = :expectedVersion", { id, expectedVersion })
      .execute();

    if (result.affected === 0) {
      const existing = await this.taskRepository.findOne({ where: { id } });
      if (!existing || existing.deletedAt) {
        throw new NotFoundException(`Task with ID ${id} not found`);
      }
      // Version mismatch -> 409 + current version (§3.3 contract)
      throw new ConflictException({
        message: "Task was modified by someone else, please refresh and retry",
        error: {
          code: "VERSION_CONFLICT",
          message: "任务已被他人修改，请刷新后重试",
          details: [
            { field: "currentVersion", message: String(existing.version) },
            {
              field: "serverUpdatedAt",
              message: new Date(existing.updatedAt).toISOString(),
            },
          ],
        },
      });
    }

    return this.findOne(id);
  }

  async updateProgress(
    id: string,
    updateProgressDto: UpdateProgressDto,
    subject: TaskAccessSubject,
  ): Promise<Task> {
    const { progress } = updateProgressDto;

    // Use transaction for atomic update
    return this.dataSource.transaction(async (manager) => {
      const task = await manager.findOne(Task, { where: { id } });

      if (!task) {
        throw new NotFoundException("Task not found");
      }

      // TD-003/T1: 写面统一谓词 — 进度改写非公共操作
      if (!canAccessTask(subject, task)) {
        throw new ForbiddenException(
          "You do not have permission to update this task",
        );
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

  /**
   * 更新任务状态
   */
  async updateStatus(
    taskId: string,
    newStatus: TaskStatus,
    subject: TaskAccessSubject,
    userType: "user" | "agent" = "user",
    reason?: string,
  ): Promise<Task> {
    // 使用事务确保数据一致性
    return this.dataSource.transaction(async (manager) => {
      // 1. 查询任务
      const task = await manager.findOne(Task, {
        where: { id: taskId },
        relations: ["statusHistories"],
      });

      if (!task) {
        throw new NotFoundException("任务不存在");
      }

      // TD-003/T1: 写面统一谓词 — 状态改写非公共操作
      if (!canAccessTask(subject, task)) {
        throw new ForbiddenException(
          "You do not have permission to update this task",
        );
      }

      const oldStatus = task.status;

      // 2. 验证状态流转
      this.statusMachine.validateTransition(oldStatus, newStatus);

      // 3. 检查是否需要原因
      if (this.statusMachine.requireReason(oldStatus, newStatus) && !reason) {
        throw new BadRequestException(
          `从 ${oldStatus} 流转到 ${newStatus} 需要填写原因`
        );
      }

      // 4. 创建状态变更记录
      const statusHistory = manager.create(TaskStatusHistory, {
        taskId,
        oldStatus,
        newStatus,
        changedBy: subject.id,
        changedByType: userType as ChangedByType,
        reason,
        // changed_at NOT NULL且库无默认值，自6f2167d起从未赋值(500潜伏)——显式赋值钉死
        changedAt: new Date(),
      });

      // 5. 更新任务状态
      task.status = newStatus;

      // 6. 保存到数据库
      await manager.save(task);
      await manager.save(statusHistory);

      return task;
    });
  }

  /**
   * 获取任务状态变更历史
   */
  async getStatusHistories(
    taskId: string,
    page: number = 1,
    limit: number = 20,
    subject?: TaskAccessSubject, // TD-003/T2: 子资源读挂闸
  ) {
    if (subject) {
      await this.assertTaskAccess(taskId, subject);
    }
    const [items, total] = await this.statusHistoryRepository.findAndCount({
      where: { taskId },
      order: { changedAt: "DESC" },
      skip: (page - 1) * limit,
      take: limit,
      // relations: ["changer"] removed - entity has no such relation (born-dead 500,
      // third latent route; changer identity available via changedBy/changerName columns)
    });

    return {
      items: items.map((item) => ({
        id: item.id,
        oldStatus: item.oldStatus,
        newStatus: item.newStatus,
        changedBy: item.changedBy,
        changedByType: item.changedByType,
        reason: item.reason || undefined,
        changedAt: item.changedAt.toISOString(),
        changerName: item.changerName,
      })),
      total,
      page,
      limit,
    };
  }


  /**
   * 增量查询任务列表（Phase 1: 增量查询机制）
   * 支持基于游标的分页、过滤、排序
   */
  async findIncremental(options: {
    since?: string; // 游标（上次查询的最后一条记录的时间戳）
    limit?: number; // 每页数量，默认20
    status?: TaskStatus; // 状态过滤
    priority?: string; // 优先级过滤
    assigneeId?: string; // 负责人过滤
    sortBy?: string; // 排序字段
    sortOrder?: 'ASC' | 'DESC'; // 排序方向
    subject?: TaskAccessSubject; // TD-003/T2: 列表过滤身份（agent面不传）
  }): Promise<{
    data: Task[];
    hasMore: boolean;
    nextCursor: string | null;
  }> {
    const {
      since,
      limit = 20,
      status,
      priority,
      assigneeId,
      sortBy = 'updatedAt',
      sortOrder = 'DESC',
    } = options;

    const queryBuilder = this.taskRepository
      .createQueryBuilder('task')
      .leftJoinAndSelect('task.assignee', 'assignee')
      .where('task.deletedAt IS NULL');

    // TD-003/T2: 列表过滤式 — 非admin只回参与行（creator∨assignee）
    if (options.subject && options.subject.role !== 'admin') {
      queryBuilder.andWhere(
        '(task.creatorId = :subjectId OR task.assigneeId = :subjectId)',
        { subjectId: options.subject.id },
      );
    }

    // 增量查询：只返回指定时间后更新的任务
    if (since) {
      queryBuilder.andWhere('task.updatedAt > :since', { since: new Date(since) });
    }

    // 状态过滤
    if (status) {
      queryBuilder.andWhere('task.status = :status', { status });
    }

    // 优先级过滤
    if (priority) {
      queryBuilder.andWhere('task.priority = :priority', { priority });
    }

    // 负责人过滤
    if (assigneeId) {
      queryBuilder.andWhere('task.assigneeId = :assigneeId', { assigneeId });
    }

    // 排序
    queryBuilder.orderBy(`task.${sortBy}`, sortOrder);

    // 分页：取limit + 1条数据，用于判断是否有更多数据
    queryBuilder.take(limit + 1);

    const tasks = await queryBuilder.getMany();

    // 判断是否有更多数据
    const hasMore = tasks.length > limit;
    const data = hasMore ? tasks.slice(0, limit) : tasks;

    // 计算下一页的游标（最后一条记录的updatedAt时间戳）
    const nextCursor = data.length > 0 ? data[data.length - 1].updatedAt.toISOString() : null;

    return {
      data,
      hasMore,
      nextCursor,
    };
  }
  async remove(id: string, subject?: TaskAccessSubject): Promise<void> {
    // TD-003/T2: remove 写闸（原fail-open越权, a8358707钉证）— 404-for-both 防枚举
    if (subject) {
      await this.assertTaskAccess(id, subject);
    } else {
      // agent面/内部调用不传subject: 保持原存在性检查
      await this.findOne(id);
    }
    await this.taskRepository.softDelete(id);
  }
}
