import { Test } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { canAccessTask } from '../../src/modules/task/services/task-access';
import { TaskService } from '../../src/modules/task/services/task.service';
import { Task } from '../../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../../src/modules/task/services/task-status-machine.service';
import { TaskStatus, TaskPriority } from '../../src/modules/task/entities/task.entity';

// TD-003/T1写面完整性: canAccessTask=creator∨assignee∨admin 统一谓词
// (Architect终裁: updateProgress/updateStatus曾无闸 — 状态完整性缺口与可见性语义无关)
describe('T1 write-surface integrity (canAccessTask unified predicate)', () => {
  it('should_canAccess_matrix', () => {
    const task = { creatorId: 'creator-1', assigneeId: 'agent-2' };
    expect(canAccessTask({ id: 'creator-1' }, task)).toBe(true);
    expect(canAccessTask({ id: 'agent-2' }, task)).toBe(true);
    expect(canAccessTask({ id: 'admin-9', role: 'admin' }, task)).toBe(true);
    expect(canAccessTask({ id: 'stranger-3' }, task)).toBe(false);
    expect(canAccessTask({ id: 'stranger-3', role: 'user' }, task)).toBe(false);
  });

  describe('task.service gates (module/DI)', () => {
    let svc: TaskService;
    const task = { id: 't1', creatorId: 'creator-1', assigneeId: 'agent-2', progress: 0, status: TaskStatus.TODO };
    const manager = {
      findOne: jest.fn().mockResolvedValue(task),
      save: jest.fn(async (t) => t),
      create: jest.fn((c) => c),
    };
    const dataSource = {
      query: jest.fn().mockResolvedValue([{ ok: true }]),
      transaction: jest.fn(async (cb) => cb(manager)),
    };

    beforeEach(async () => {
      jest.clearAllMocks();
      manager.findOne.mockResolvedValue({ ...task });
      const module = await Test.createTestingModule({
        providers: [
          TaskService,
          { provide: getRepositoryToken(Task), useValue: { findOne: jest.fn().mockResolvedValue({ ...task, deletedAt: null }), createQueryBuilder: jest.fn(() => ({ update: () => ({ set: () => ({ where: () => ({ execute: () => Promise.resolve({ affected: 1 }) }) }) }) })) } },
          { provide: getRepositoryToken(TaskStatusHistory), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => x) } },
          { provide: TaskStatusMachineService, useValue: { validateTransition: jest.fn(), requireReason: jest.fn().mockReturnValue(false) } },
          { provide: DataSource, useValue: dataSource },
        ],
      }).compile();
      svc = module.get(TaskService);
    });

    it('should_403_progress_when_stranger', async () => {
      await expect(
        svc.updateProgress('t1', { progress: 50 }, { id: 'stranger-3' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should_pass_progress_when_assignee_and_admin', async () => {
      await expect(
        svc.updateProgress('t1', { progress: 50 }, { id: 'agent-2' }),
      ).resolves.toBeTruthy();
      await expect(
        svc.updateProgress('t1', { progress: 60 }, { id: 'admin-9', role: 'admin' }),
      ).resolves.toBeTruthy();
    });

    it('should_403_status_when_stranger_and_pass_when_creator', async () => {
      await expect(
        svc.updateStatus('t1', TaskStatus.IN_PROGRESS, { id: 'stranger-3' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        svc.updateStatus('t1', TaskStatus.IN_PROGRESS, { id: 'creator-1' }),
      ).resolves.toBeTruthy();
    });

    it('should_keep_update_gate_unified_via_canAccess', async () => {
      await expect(
        svc.update('t1', { title: 'x', expectedVersion: 1 } as any, { id: 'stranger-3' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        svc.update('t1', { title: 'x', expectedVersion: 1 } as any, { id: 'creator-1' }),
      ).resolves.toBeTruthy();
    });
  });
});
