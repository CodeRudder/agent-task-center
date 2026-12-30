import { BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Put,
  Param,
  Delete,
  Request,
  Query,
  ParseUUIDPipe,
} from "@nestjs/common";
import { resolvePagination } from '../../common/utils/pagination.util';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiOkResponse,
} from "@nestjs/swagger";
import { TaskService } from "./services/task.service";
import { CommentService } from "../comment/comment.service";
import { CreateTaskCommentDto } from "../comment/dto/create-task-comment.dto";
import {
  CreateTaskDto,
  UpdateTaskDto,
  UpdateProgressDto,
  QueryTaskDto,
} from "./dto/task.dto";
import {
  UpdateTaskStatusDto,
  GetStatusHistoriesQuery,
  StatusHistoriesResponse,
} from "./dto/update-task-status.dto";
import { Task, TaskStatus, TaskPriority } from "./entities/task.entity";
import { Public } from "../../common/decorators/public.decorator";

@ApiTags("tasks")
@ApiBearerAuth()
@Controller("tasks")
export class TaskController {
  constructor(
    private readonly taskService: TaskService,
    private readonly commentService: CommentService,
  ) {}

  @Post()
  @ApiOperation({ summary: "Create a new task" })
  async create(
    @Body() createTaskDto: CreateTaskDto,
    @Request() req: any,
  ): Promise<Task> {
    // JWT认证后req.user一定存在，直接使用req.user.id
    return this.taskService.create(createTaskDto, req.user.id);
  }

  @Get()
  @ApiOperation({ summary: "Get all tasks with filters" })
  @ApiQuery({ name: "status", required: false, enum: TaskStatus })
  @ApiQuery({ name: "priority", required: false, enum: TaskPriority })
  @ApiQuery({ name: "assigneeId", required: false })
  @ApiQuery({ name: "search", required: false, description: "Search in title and description" })
  @ApiQuery({ name: "page", required: false, type: Number })
  @ApiQuery({ name: "pageSize", required: false, type: Number })
  @ApiQuery({ name: "since", required: false, description: "Incremental query - only return tasks updated after this timestamp (ISO 8601)" })
  async findAll(@Query() query: QueryTaskDto): Promise<{ items: Task[]; total: number }> {
    // DTO化 (BUG-V106-04/-05): whitelist+numeric guards live in QueryTaskDto.
    // Legacy keys (tags/parentId/sortBy/sortOrder) are accepted-and-ignored there.
    return this.taskService.findAll({ ...query });
  }

  @Get('incremental')
  @ApiOperation({ summary: 'Incremental query for tasks (cursor-based pagination)' })
  @ApiQuery({ name: 'since', required: false, description: 'Cursor - timestamp of last task from previous query' })
  @ApiQuery({ name: 'limit', required: false, type: Number, description: 'Number of tasks per page (default: 20)' })
  @ApiQuery({ name: 'status', required: false, enum: TaskStatus })
  @ApiQuery({ name: 'priority', required: false })
  @ApiQuery({ name: 'assigneeId', required: false })
  @ApiQuery({ name: 'sortBy', required: false, description: 'Sort field: createdAt, updatedAt, dueDate (default: updatedAt)' })
  @ApiQuery({ name: 'sortOrder', required: false, description: 'Sort order: ASC, DESC (default: DESC)' })
  async findIncremental(
    @Query('since') since?: string,
    @Query('limit') limit?: string, // D-PG-1同型根治: string型防全局pipe对缺省number型@Query注入NaN（遗留池"incremental limit同型"，实证: 无参limit被注入NaN→恒400不default）
    @Query('status') status?: TaskStatus,
    @Query('priority') priority?: string,
    @Query('assigneeId') assigneeId?: string,
    @Query('sortBy') sortBy?: string,
    @Query('sortOrder') sortOrder?: 'ASC' | 'DESC',
  ): Promise<{ data: Task[]; hasMore: boolean; nextCursor: string | null }> {
    // BUG-V106-05 same-domain closure: negative/non-int limit previously hit skip/take -> 500
    // D-PG-1同型: absent -> undefined -> default 20; 显式空串/垃圾/NaN恒400不default（区分度保住）
    const parsedLimit = limit === undefined ? 20 : Number(limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      throw new BadRequestException('limit must be an integer between 1 and 100');
    }
    return this.taskService.findIncremental({
      since,
      limit: parsedLimit,
      status,
      priority,
      assigneeId,
      sortBy: sortBy || 'updatedAt',
      sortOrder: sortOrder || 'DESC',
    });
  }

  /**
   * v1.0.9 方案①: 登录可读负责人选项(代理自/admin/agents线迁移)
   * 配对纪律: dev2 FE切本端点后, admin.controller才收紧@Roles('admin') — 不切换不收紧
   * 注意: 静态段必须声明在 @Get(':id') 之前, 否则被路径参数吞掉
   */
  @Get("assignee-options")
  @ApiOperation({ summary: "负责人选项列表(登录可读, 六字段面无关, 纯数组{id,name,status})" })
  @ApiOkResponse({ status: 200, description: "纯数组, 无分页信封", schema: {
    type: "array",
    items: { type: "object", properties: {
      id: { type: "string", format: "uuid" },
      name: { type: "string" },
      status: { type: "string", enum: ["online", "offline", "busy"] },
    }, required: ["id", "name", "status"] },
  } })
  async getAssigneeOptions() {
    return this.taskService.getAssigneeOptions();
  }

  @Get(":id")
  @ApiOperation({
    summary: "Get task by ID (with nextStatuses/reasonRequired per §4.5)",
  })
  async findOne(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
  ) {
    return this.taskService.findOneDetail(id);
  }

  @Put(":id")
  @ApiOperation({ summary: "Update task (PUT)" })
  async updatePut(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() updateTaskDto: UpdateTaskDto,
    @Request() req: any,
  ): Promise<Task> {
    return this.taskService.update(id, updateTaskDto, { id: req.user.id, role: req.user.role });
  }

  @Patch(":id")
  @ApiOperation({ summary: "Update task" })
  async update(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() updateTaskDto: UpdateTaskDto,
    @Request() req: any,
  ): Promise<Task> {
    return this.taskService.update(id, updateTaskDto, { id: req.user.id, role: req.user.role });
  }

  @Patch(":id/progress")
  @ApiOperation({ summary: "Update task progress" })
  async updateProgress(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() updateProgressDto: UpdateProgressDto,
    @Request() req: any,
  ): Promise<Task> {
    return this.taskService.updateProgress(id, updateProgressDto, { id: req.user.id, role: req.user.role });
  }

  @Patch(":id/status")
  @ApiOperation({ summary: "Update task status" })
  async updateStatus(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() dto: UpdateTaskStatusDto,
    @Request() req: any,
  ): Promise<Task> {
    return this.taskService.updateStatus(
      id,
      dto.status,
      { id: req.user.id, role: req.user.role }, // TaskAccessSubject (P1: bare string made canAccessTask always-false)
      req.user.type || "user",
      dto.reason,
      dto.expectedVersion,
    );
  }

  @Get(":id/status-histories")
  @ApiOperation({ summary: "Get task status histories" })
  async getStatusHistories(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Query() query: GetStatusHistoriesQuery,
  ): Promise<StatusHistoriesResponse> {
    return this.taskService.getStatusHistories(
      id,
      query.page || 1,
      query.limit || 20,
    );
  }

  @Get(":id/comments")
  @ApiOperation({ summary: "Get task comments (compatibility endpoint)" })
  @ApiQuery({ name: "page", required: false, type: Number })
  @ApiQuery({ name: "pageSize", required: false, type: Number })
  async getTaskComments(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Query("page") page: string = "1", // D-PG-1: string型+显式默认（对齐/comments/task/:id已证模式, QA R1 18e08f8c）
    @Query("pageSize") pageSize: string = "20",
  ): Promise<{ total: number; page: number; pageSize: number; comments: any[] }> {
    // v1.0.21 C4: compat端点守卫化（原裸Number无上限=无界take）——C2钳制口径
    const { page: p, pageSize: ps } = resolvePagination(page, pageSize);
    return this.commentService.findByTaskId(id, p, ps);
  }

  @Get(":id/history")
  @ApiOperation({ summary: "Get task history (compatibility endpoint)" })
  @ApiQuery({ name: "page", required: false, type: Number })
  @ApiQuery({ name: "limit", required: false, type: Number })
  async getTaskHistory(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Query("page") page: string = "1", // D-PG-1: 同上
    @Query("limit") limit: string = "20",
  ): Promise<any> {
    // 返回状态历史作为任务历史
    // v1.0.21 C4: compat端点守卫化（C2钳制口径）
    const { page: p, pageSize: ps } = resolvePagination(page, limit);
    return this.taskService.getStatusHistories(id, p, ps);
  }

  @Delete(":id")
  @ApiOperation({ summary: "Delete task" })
  async remove(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Request() req: any,
  ): Promise<void> {
    // BUG-2026-12-10-01 (P1): DELETE写面接入统一谓词 — subject与update端点同法提取
    return this.taskService.remove({ id: req.user.id, role: req.user.role }, id);
  }

  @Post(':id/comments')
  @ApiOperation({ summary: 'Create a comment for a task' })
  async createComment(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    // BUG-01/BUG-07: typed DTO required — metatype `any` made the global
    // ValidationPipe skip validation entirely ({} -> 500, "" -> 201 persisted).
    @Body() createCommentDto: CreateTaskCommentDto,
    @Request() req: any,
  ) {
    return this.commentService.create({ id: req.user.id, role: req.user.role }, {
      ...createCommentDto,
      taskId: id,
    });
  }

  @Delete(':id/comments/:commentId')
  @ApiOperation({ summary: 'Delete a comment' })
  async deleteComment(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Param('commentId', new ParseUUIDPipe({ version: '4' })) commentId: string,
    @Request() req: any,
  ) {
    await this.commentService.remove(req.user.id, commentId); // theirs签名(userId, commentId)
    return { success: true };
  }
}
