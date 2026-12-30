import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
  Logger,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, DataSource } from "typeorm";
import { toUserSummary } from '../../user/dto/user-summary.dto';
import { Agent } from '../../agents/entities/agent.entity';
import { TaskPriority, Task, TaskStatus } from "../entities/task.entity";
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
  private readonly logger = new Logger(TaskService.name);

  /** §6 PRD埋点: 结构化单行JSON事件, ops侧聚合; 零schema变更 (v1.0.9+) */
  private telemetry(event: string, payload: Record<string, unknown>): void {
    this.logger.log(JSON.stringify({ event, ts: new Date().toISOString(), ...payload }));
  }

  constructor(
    @InjectRepository(Task)
    private taskRepository: Repository<Task>,
    @InjectRepository(TaskStatusHistory)
    private statusHistoryRepository: Repository<TaskStatusHistory>,
    private statusMachine: TaskStatusMachineService,
    private dataSource: DataSource,
    // @Optional(末位防TS1016): 仅assignee-options(v1.0.9)消费; 既有单测DI面零扰动 — prod由TaskModule forFeature([.., Agent])保证
    @Optional()
    @InjectRepository(Agent)
    private agentRepository?: Repository<Agent>,
  ) {}

  /**
   * GET /tasks/assignee-options (v1.0.9 方案①: dev2 FE switch依赖, 不切换不收紧配对前置)
   * 契约: 登录可读(仅JwtAuthGuard, 无@Roles), 纯数组 {id,name,status}[], 无分页信封
   * 数据源=agents表(与退役/admin/agents列表线同源, FE仅消费id+name)
   */
  async getAssigneeOptions(): Promise<Array<{ id: string; name: string; status: Agent['status'] }>> {
    if (!this.agentRepository) throw new Error('Agent repo not registered (TaskModule forFeature missing Agent)');
    return this.agentRepository.find({
      select: { id: true, name: true, status: true },
      order: { name: 'ASC' },
    });
  }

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
    priority?: TaskPriority; // BUG-V106-04: GET /tasks priority filter (was silently ignored)
    assigneeId?: string;
    search?: string; // 搜索参数
    page?: number;
    pageSize?: number;
    since?: string; // Phase 1: 增量查询 - 只返回指定时间后更新的任务
  }): Promise<{ items: Task[]; total: number; page: number; pageSize: number }> {
    // v1.0.21 C1: 默认pageSize 10→20（统一契约, 预研简报51214459）; 响应回显page/pageSize（NPF-PG-1）
    const { status, priority, assigneeId, search, page = 1, pageSize = 20, since } = options;

    const queryBuilder = this.taskRepository
      .createQueryBuilder("task")
      .leftJoinAndSelect("task.assignee", "assignee")
      .where("task.deletedAt IS NULL");

    if (status) {
      queryBuilder.andWhere("task.status = :status", { status });
    }

    // BUG-V106-04: priority filter (same pattern as findIncremental)
    if (priority) {
      queryBuilder.andWhere("task.priority = :priority", { priority });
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

    // BUG-V108-03: assignee 六字段安全投影（password/phone/feishuOpenId/preferences 不出关系面）
    // 未加载/空assignee保持原形态(undefined/null), 键集不新增 — 零响应形状漂移
    for (const item of items) {
      if (item.assignee) item.assignee = toUserSummary(item.assignee) as any;
    }

    return { items, total, page, pageSize };
  }

  async findOne(id: string): Promise<Task> {
    const task = await this.taskRepository.findOne({
      where: { id },
      relations: ["assignee", "statusHistories", "dependencies"],
    });

    if (!task) {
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
          if (depTask && depTask.status !== TaskStatus.COMPLETED) {
            isBlockedByDependency = true;
            break;
          }
        }
      }
    }

    // BUG-V108-03: assignee 六字段安全投影（detail 面同口径）
    if (task.assignee) task.assignee = toUserSummary(task.assignee) as any;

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
      // BUG-2026-12-09-01 P3: 自动完成/回退同步维护completedAt（与/status流转同一不变量）
      if (progress === 100) {
        if (task.status !== TaskStatus.COMPLETED) {
          task.completedAt = new Date();
        }
        task.status = TaskStatus.COMPLETED;
      } else if (progress > 0) {
        if (task.status === TaskStatus.COMPLETED) {
          task.completedAt = null;
        }
        task.status = TaskStatus.IN_PROGRESS;
      }

      return manager.save(task);
    });
  }

  /**
   * §4.5: task detail + status-machine rendering fields for the frontend
   */
  async findOneDetail(
    id: string,
  ): Promise<Task & { nextStatuses: TaskStatus[]; reasonRequired: boolean }> {
    const task = await this.findOne(id);
    const nextStatuses = this.statusMachine.getNextStatuses(task.status);
    const reasonRequired = nextStatuses.some((s) =>
      this.statusMachine.requireReason(task.status, s),
    );
    return Object.assign(task, { nextStatuses, reasonRequired });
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
    expectedVersion?: number,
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

      // §8.4: expectedVersion guard (404/409 per §3.3, same as PATCH /:id)
      if (expectedVersion !== undefined && task.version !== expectedVersion) {
        throw new ConflictException({
          message: "Task was modified by someone else, please refresh and retry",
          error: {
            code: "VERSION_CONFLICT",
            message: "任务已被他人修改，请刷新后重试",
            details: [
              { field: "currentVersion", message: String(task.version) },
              {
                field: "serverUpdatedAt",
                message: new Date(task.updatedAt).toISOString(),
              },
            ],
          },
        });
      }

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
      // BUG-2026-12-09-01 P3: 进入completed钉completedAt；离开completed清空（不变量：
      // completed_at非空 ⇔ status=completed，迁移回填行除外）
      if (newStatus === TaskStatus.COMPLETED && oldStatus !== TaskStatus.COMPLETED) {
        task.completedAt = new Date();
      } else if (oldStatus === TaskStatus.COMPLETED && newStatus !== TaskStatus.COMPLETED) {
        task.completedAt = null;
      }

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
  ) {
    const [items, total] = await this.statusHistoryRepository.findAndCount({
      where: { taskId },
      order: { changedAt: "DESC" },
      skip: (page - 1) * limit,
      take: limit,
      // BUG-V106-06: no `changer` relation exists on TaskStatusHistoryEntity
      // (changerName/changerId are flat columns) — requesting it made TypeORM
      // throw and this endpoint 500. Flat columns are returned as-is. (a7cf15f same method)
    });

    const result = {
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

    this.telemetry('task.status-history.query', { taskId, page, limit, total });
    return result;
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

    // BUG-V108-03: assignee 六字段安全投影（增量面同口径, 空值透传）
    for (const t of data) {
      if (t.assignee) t.assignee = toUserSummary(t.assignee) as any;
    }

    // 计算下一页的游标（最后一条记录的updatedAt时间戳）
    const nextCursor = data.length > 0 ? data[data.length - 1].updatedAt.toISOString() : null;

    return {
      data,
      hasMore,
      nextCursor,
    };
  }
  async remove(subject: TaskAccessSubject, id: string): Promise<void> {
    const task = await this.findOne(id);

    // BUG-2026-12-10-01 (P1): DELETE此前无属主闸 — 统一谓词收口(creator∨assignee∨admin), 404先行不泄漏存在性
    if (!canAccessTask(subject, task)) {
      throw new ForbiddenException(
        "You do not have permission to delete this task",
      );
    }

    await this.taskRepository.softDelete(id);
    this.telemetry('task.delete', { taskId: id, userId: subject.id });
  }
}
