import { Public } from '../../common/decorators/public.decorator';
import { resolvePagination } from '../../common/utils/pagination.util';
import { AgentRateLimitGuard } from '../../common/guards/agent-rate-limit.guard';
import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
  UseGuards,
  Request,
  ParseUUIDPipe, ForbiddenException } from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { ApiTokenGuard } from '../auth/guards/api-token.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { CommentService } from '../comment/comment.service';
import { TaskService } from '../task/services/task.service'; // theirs正身
import {
  CreateAgentCommentDto,
  QueryAgentCommentsDto,
} from './dto/agent-comment.dto';

@ApiTags('agent/comments')
@ApiBearerAuth()
@Public()
@Controller('agent/tasks')
@UseGuards(ApiTokenGuard, PermissionsGuard, AgentRateLimitGuard)
export class AgentCommentsController {
  constructor(
    private readonly commentService: CommentService,
    private readonly taskService: TaskService,
  ) {}

  @Post(':taskId/comments')
  @RequirePermissions('comment:create')
  @ApiOperation({ summary: 'Agent添加任务评论' })
  @ApiResponse({ status: 201, description: '评论添加成功' })
  @ApiResponse({ status: 401, description: '未授权' })
  @ApiResponse({ status: 403, description: '只能对自己的任务添加评论' })
  async addComment(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Body() createCommentDto: CreateAgentCommentDto,
    @Request() req,
  ) {
    // 验证任务所有权：只能对自己的任务添加评论
    const task = await this.taskService.findOne(taskId);
    if (task.assigneeId !== req.user.id) {
      throw new ForbiddenException('只能对自己的任务添加评论');
    }

    const comment = await this.commentService.create({ id: req.user.id }, {
      ...createCommentDto,
      // theirs CreateCommentDto.mentions = string[](username); agent面 MentionDto{userId} → 投影
      mentions: createCommentDto.mentions?.map((m) => m.userId),
      taskId,
    }); // theirs签名(userId, dto)

    return {
      success: true,
      data: comment,
      message: '评论添加成功',
    };
  }

  @Get(':taskId/comments')
  @RequirePermissions('comment:read')
  @ApiOperation({ summary: 'Agent获取任务评论列表' })
  @ApiResponse({ status: 200, description: '返回评论列表' })
  @ApiResponse({ status: 401, description: '未授权' })
  @ApiResponse({ status: 403, description: '只能查看自己任务的评论' })
  async getComments(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Query() query: QueryAgentCommentsDto,
    @Request() req,
  ) {
    // 验证任务所有权
    const task = await this.taskService.findOne(taskId);
    if (task.assigneeId !== req.user.id) {
      throw new ForbiddenException('只能查看自己任务的评论');
    }

    // v1.0.21 C4: agent面同守卫（C2钳制口径）
    const { page: p, pageSize: ps } = resolvePagination(query.page, query.pageSize);
    const result = await this.commentService.findByTaskId(
      taskId,
      p,
      ps,
    ); // theirs签名(taskId, page, pageSize)

    return {
      success: true,
      data: result,
    };
  }
}
