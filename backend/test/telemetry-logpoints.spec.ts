import { Test } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CommentService } from '../src/modules/comment/comment.service';
import { Comment } from '../src/modules/comment/entities/comment.entity';
import { CommentMention } from '../src/modules/comment/entities/comment-mention.entity';
import { CommentHistory } from '../src/modules/comment/entities/comment-history.entity';
import { User } from '../src/modules/user/entities/user.entity';
import { NotificationService } from '../src/modules/notification/notification.service';
import { TaskService } from '../src/modules/task/services/task.service';
import { Task } from '../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../src/modules/task/services/task-status-machine.service';

/**
 * PRD §6 telemetry log points (v1.0.9+): comment.create / comment.delete /
 * task.status-history.query — single-line JSON via standard logger, ops-side
 * aggregation, zero schema change.
 */
describe('should_emit_structured_telemetry_events_on_comment_and_history_planes', () => {
  let commentService: CommentService;
  let taskService: TaskService;
  let logSpy: jest.SpyInstance;

  beforeEach(async () => {
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});

    const moduleRef = await Test.createTestingModule({
      providers: [
        CommentService,
        TaskService,
        { provide: getRepositoryToken(Comment), useValue: {} },
        { provide: getRepositoryToken(CommentMention), useValue: {} },
        { provide: getRepositoryToken(CommentHistory), useValue: {} },
        { provide: getRepositoryToken(User), useValue: {} },
        {
          provide: DataSource,
          useValue: {
            manager: {
              findOne: jest
                .fn()
                .mockResolvedValue({ id: 't-1', creatorId: 'user-1', assigneeId: null }),
            },
            transaction: jest.fn().mockResolvedValue({ id: 'c-new', taskId: 't-1' }),
          },
        },
        { provide: NotificationService, useValue: {} },
        { provide: getRepositoryToken(Task), useValue: {} },
        {
          provide: getRepositoryToken(TaskStatusHistory),
          useValue: {
            findAndCount: jest.fn().mockResolvedValue([
              [
                {
                  id: 'sh1',
                  oldStatus: 'todo',
                  newStatus: 'in_progress',
                  changedBy: 'user-1',
                  changedByType: 'user',
                  reason: null,
                  changedAt: new Date('2026-12-02T00:00:00Z'),
                  changerName: 'alice',
                },
              ],
              1,
            ]),
          },
        },
        { provide: TaskStatusMachineService, useValue: {} },
      ],
    }).compile();

    commentService = moduleRef.get(CommentService);
    taskService = moduleRef.get(TaskService);
  });

  afterEach(() => logSpy.mockRestore());

  const eventsLogged = () =>
    logSpy.mock.calls
      .map((args) => args[0])
      .filter((line: string) => typeof line === 'string' && line.startsWith('{'))
      .map((line: string) => JSON.parse(line));

  it('should_log_comment_create_event_with_ids', async () => {
    await commentService.create(
      { id: 'user-1', role: 'user' } as any,
      { taskId: 't-1', content: 'hello' } as any,
    );
    const ev = eventsLogged().find((e) => e.event === 'comment.create');
    expect(ev).toBeDefined();
    expect(ev.commentId).toBe('c-new');
    expect(ev.taskId).toBe('t-1');
    expect(ev.userId).toBe('user-1');
  });

  it('should_log_comment_delete_event_with_ids', async () => {
    (commentService as any).commentRepository.findOne = jest
      .fn()
      .mockResolvedValue({ id: 'c-1', taskId: 't-1', authorId: 'user-1' });
    (commentService as any).commentRepository.softDelete = jest.fn().mockResolvedValue({});
    await commentService.remove('user-1', 'c-1');
    const ev = eventsLogged().find((e) => e.event === 'comment.delete');
    expect(ev).toBeDefined();
    expect(ev.commentId).toBe('c-1');
    expect(ev.taskId).toBe('t-1');
    expect(ev.userId).toBe('user-1');
  });

  it('should_log_status_history_query_event_with_page_and_total', async () => {
    await taskService.getStatusHistories('task-9', 2, 20);
    const ev = eventsLogged().find((e) => e.event === 'task.status-history.query');
    expect(ev).toBeDefined();
    expect(ev.taskId).toBe('task-9');
    expect(ev.page).toBe(2);
    expect(ev.limit).toBe(20);
    expect(ev.total).toBe(1);
  });
});
