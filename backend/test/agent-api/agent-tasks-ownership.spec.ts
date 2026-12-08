/**
 * BUG-V5-02 回归: /agent/tasks/{id} 全路由组所有权校验必须抛403
 * (旧实现返回200+错误envelope, HTTP层恒成功, QA判越权穿透)
 */
import { Test } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { AgentTasksController } from '../../src/modules/agent-api/agent-tasks.controller';
import { ApiTokenGuard } from '../../src/modules/auth/guards/api-token.guard';
import { PermissionsGuard } from '../../src/modules/auth/guards/permissions.guard';
import { TaskService } from '../../src/modules/task/services/task.service'; // theirs正身(controller同源)
import { CommentService } from '../../src/modules/comment/comment.service';
import { AgentCommentsController } from '../../src/modules/agent-api/agent-comments.controller';

describe('BUG-V5-02 所有权校验 (B打A任务必须HTTP 403)', () => {
  const AGENT_A = 'aaaaaaaa-1111-4111-8111-111111111111';
  const AGENT_B = 'bbbbbbbb-2222-4222-8222-222222222222';
  const TASK_OF_A = { id: 'task-1', assigneeId: AGENT_A, title: 'A的任务' };

  let controller: AgentTasksController;
  let commentsController: AgentCommentsController;
  const taskService = { findOne: jest.fn(), update: jest.fn(), updateProgress: jest.fn() };
  const commentService = { create: jest.fn(), findByTaskId: jest.fn().mockResolvedValue({ total: 0, page: 1, pageSize: 20, comments: [] }) }; // theirs签名

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [AgentTasksController, AgentCommentsController],
      providers: [
        { provide: TaskService, useValue: taskService },
        { provide: CommentService, useValue: commentService },
      ],
    })
      .overrideGuard(ApiTokenGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = moduleRef.get(AgentTasksController);
    commentsController = moduleRef.get(AgentCommentsController);
    taskService.findOne.mockResolvedValue(TASK_OF_A);
  });

  const reqOf = (id: string) => ({ user: { id } });

  it('should_403_when_B_gets_detail_of_A_task', async () => {
    await expect(controller.getTask('task-1', reqOf(AGENT_B))).rejects.toThrow(ForbiddenException);
    const err = await controller.getTask('task-1', reqOf(AGENT_B)).catch((e) => e);
    expect(err.getStatus()).toBe(403);
  });

  it('should_403_when_B_updates_progress_of_A_task', async () => {
    await expect(controller.updateProgress('task-1', { progress: 50 } as any, reqOf(AGENT_B)))
      .rejects.toThrow(ForbiddenException);
    expect(taskService.updateProgress).not.toHaveBeenCalled();
  });

  it('should_403_when_B_starts_A_task', async () => {
    await expect(controller.startTask('task-1', reqOf(AGENT_B))).rejects.toThrow(ForbiddenException);
    expect(taskService.update).not.toHaveBeenCalled();
  });

  it('should_403_when_B_completes_A_task', async () => {
    await expect(controller.completeTask('task-1', {} as any, reqOf(AGENT_B)))
      .rejects.toThrow(ForbiddenException);
    expect(taskService.update).not.toHaveBeenCalled();
  });

  it('should_403_when_B_lists_comments_of_A_task', async () => {
    await expect(commentsController.getComments('task-1', {} as any, reqOf(AGENT_B)))
      .rejects.toThrow(ForbiddenException);
    expect(commentService.findByTaskId).not.toHaveBeenCalled();
  });

  it('should_403_when_B_adds_comment_to_A_task', async () => {
    await expect(commentsController.addComment('task-1', { content: 'x' } as any, reqOf(AGENT_B)))
      .rejects.toThrow(ForbiddenException);
    expect(commentService.create).not.toHaveBeenCalled();
  });

  it('should_allow_owner_full_access', async () => {
    taskService.update.mockResolvedValue({ ...TASK_OF_A, status: 'completed' });
    taskService.updateProgress.mockResolvedValue(TASK_OF_A);
    await expect(controller.getTask('task-1', reqOf(AGENT_A))).resolves.toMatchObject({ success: true });
    await expect(controller.startTask('task-1', reqOf(AGENT_A))).resolves.toMatchObject({ success: true });
    await expect(controller.completeTask('task-1', {} as any, reqOf(AGENT_A))).resolves.toMatchObject({ success: true });
    await expect(commentsController.getComments('task-1', {} as any, reqOf(AGENT_A))).resolves.toBeDefined();
  });

  it('should_not_leak_task_data_on_403', async () => {
    try {
      await controller.getTask('task-1', reqOf(AGENT_B));
      fail('should have thrown');
    } catch (e) {
      const body = (e as any).getResponse?.() ?? {};
      expect(JSON.stringify(body)).not.toContain('A的任务');
    }
  });
});
