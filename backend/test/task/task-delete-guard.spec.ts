import { Test } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TaskService } from '../../src/modules/task/services/task.service';
import { Task } from '../../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../../src/modules/task/services/task-status-machine.service';

// BUG-2026-12-10-01 (P1): DELETE /tasks/:id 原实现仅 findOne+softDelete, 无属主谓词 —
// 任意登录用户可软删任意任务。remove() 现接入 canAccessTask 统一谓词(creator∨assignee∨admin),
// 404先行(谓词前), 与 update/updateProgress/updateStatus 写面同口径 (TD-003/T1 收口)。
describe('BUG-2026-12-10-01: DELETE /tasks/:id ownership guard', () => {
  let svc: TaskService;
  const baseTask = {
    id: 't1',
    creatorId: 'creator-1',
    assigneeId: 'agent-2',
    status: 'todo',
    deletedAt: null,
  };
  let softDelete: jest.Mock;

  beforeEach(async () => {
    softDelete = jest.fn().mockResolvedValue({ affected: 1 });
    const repo = {
      findOne: jest.fn(),
      softDelete,
    };
    const module = await Test.createTestingModule({
      providers: [
        TaskService,
        { provide: getRepositoryToken(Task), useValue: repo },
        { provide: getRepositoryToken(TaskStatusHistory), useValue: { create: jest.fn(), save: jest.fn() } },
        { provide: TaskStatusMachineService, useValue: { validateTransition: jest.fn(), requireReason: jest.fn().mockReturnValue(false) } },
        { provide: DataSource, useValue: { query: jest.fn(), transaction: jest.fn(async (cb) => cb(repo)) } },
      ],
    }).compile();
    svc = module.get(TaskService);
  });

  it('should_403_when_stranger_deletes', async () => {
    (svc as any).taskRepository.findOne.mockResolvedValue({ ...baseTask });
    await expect(
      svc.remove({ id: 'stranger-3' }, 't1'),
    ).rejects.toThrow(
      new ForbiddenException('You do not have permission to delete this task'),
    );
    expect(softDelete).not.toHaveBeenCalled();
  });

  it('should_403_when_stranger_with_user_role_deletes', async () => {
    (svc as any).taskRepository.findOne.mockResolvedValue({ ...baseTask });
    await expect(
      svc.remove({ id: 'stranger-3', role: 'user' }, 't1'),
    ).rejects.toThrow(ForbiddenException);
    expect(softDelete).not.toHaveBeenCalled();
  });

  it('should_soft_delete_when_creator_deletes', async () => {
    (svc as any).taskRepository.findOne.mockResolvedValue({ ...baseTask });
    await expect(
      svc.remove({ id: 'creator-1' }, 't1'),
    ).resolves.toBeUndefined();
    expect(softDelete).toHaveBeenCalledTimes(1);
    expect(softDelete).toHaveBeenCalledWith('t1');
  });

  it('should_soft_delete_when_assignee_deletes', async () => {
    (svc as any).taskRepository.findOne.mockResolvedValue({ ...baseTask });
    await expect(
      svc.remove({ id: 'agent-2' }, 't1'),
    ).resolves.toBeUndefined();
    expect(softDelete).toHaveBeenCalledTimes(1);
    expect(softDelete).toHaveBeenCalledWith('t1');
  });

  it('should_soft_delete_when_admin_deletes', async () => {
    (svc as any).taskRepository.findOne.mockResolvedValue({ ...baseTask });
    await expect(
      svc.remove({ id: 'admin-9', role: 'admin' }, 't1'),
    ).resolves.toBeUndefined();
    expect(softDelete).toHaveBeenCalledTimes(1);
    expect(softDelete).toHaveBeenCalledWith('t1');
  });

  it('should_404_before_predicate_when_task_missing', async () => {
    (svc as any).taskRepository.findOne.mockResolvedValue(null);
    // 谓词前404: 无权者也只见404, 不泄漏存在性
    await expect(
      svc.remove({ id: 'stranger-3' }, 'missing-1'),
    ).rejects.toThrow(NotFoundException);
    expect(softDelete).not.toHaveBeenCalled();
  });
});
