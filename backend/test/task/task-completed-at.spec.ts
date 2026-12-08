import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TaskService } from '../../src/modules/task/services/task.service';
import { Task, TaskStatus } from '../../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../../src/modules/task/services/task-status-machine.service';

// BUG-2026-12-09-01 P3 (PM 06:00裁决): completedAt不变量
// 不变量: completed_at非空 ⇔ status=completed（迁移回填行除外）
describe('Task completedAt stamping (BUG-2026-12-09-01 P3)', () => {
  let svc: TaskService;
  let managerMock: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let savedTasks: any[];

  const taskOf = (status: TaskStatus, version = 5) => ({
    id: 't1',
    creatorId: 'creator-1',
    status,
    version,
    progress: 0,
    completedAt: null,
    updatedAt: new Date('2026-12-09T05:00:00Z'),
    deletedAt: null,
  });

  beforeEach(async () => {
    savedTasks = [];
    managerMock = {
      findOne: jest.fn().mockResolvedValue(taskOf(TaskStatus.IN_PROGRESS)),
      create: jest.fn((x) => x),
      save: jest.fn(async (t: any) => {
        if (t && 'version' in t && !('changedByType' in t)) savedTasks.push(t);
        return t;
      }),
    };
    const dataSource = {
      query: jest.fn(),
      transaction: jest.fn(async (cb: Function) => cb(managerMock)),
    };
    const repo = {
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(() => ({
        update: () => ({ set: () => ({ where: () => ({ execute: () => Promise.resolve({ affected: 1 }) }) }) }),
      })),
    };
    const module = await Test.createTestingModule({
      providers: [
        TaskService,
        { provide: getRepositoryToken(Task), useValue: repo },
        { provide: getRepositoryToken(TaskStatusHistory), useValue: { create: jest.fn(), save: jest.fn() } },
        { provide: TaskStatusMachineService, useValue: new TaskStatusMachineService() },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();
    svc = module.get(TaskService);
  });

  it('should_stamp_completedAt_when_in_progress_to_completed_via_status', async () => {
    const result = await svc.updateStatus(
      't1',
      TaskStatus.COMPLETED,
      { id: 'creator-1' },
      'user',
      undefined,
      5,
    );
    expect(result.status).toBe(TaskStatus.COMPLETED);
    const saved = savedTasks.find((t) => t.status === TaskStatus.COMPLETED);
    expect(saved).toBeTruthy();
    expect(saved.completedAt).toBeInstanceOf(Date);
  });

  it('should_not_stamp_completedAt_for_non_completed_transition', async () => {
    managerMock.findOne.mockResolvedValueOnce(taskOf(TaskStatus.TODO));
    await svc.updateStatus('t1', TaskStatus.IN_PROGRESS, { id: 'creator-1' }, 'user', undefined, 5);
    const saved = savedTasks.find((t) => t.status === TaskStatus.IN_PROGRESS);
    expect(saved).toBeTruthy();
    expect(saved.completedAt).toBeNull();
  });

  it('should_stamp_completedAt_on_progress_100_autocomplete', async () => {
    const result = await svc.updateProgress('t1', { progress: 100 } as any, { id: 'creator-1' });
    expect(result.status).toBe(TaskStatus.COMPLETED);
    const saved = savedTasks.find((t) => t.status === TaskStatus.COMPLETED);
    expect(saved).toBeTruthy();
    expect(saved.completedAt).toBeInstanceOf(Date);
  });

  it('should_clear_completedAt_when_progress_flips_back_from_completed', async () => {
    const done = taskOf(TaskStatus.COMPLETED);
    done.completedAt = new Date('2026-12-09T05:30:00Z');
    done.progress = 100;
    managerMock.findOne.mockResolvedValueOnce(done);
    const result = await svc.updateProgress('t1', { progress: 50 } as any, { id: 'creator-1' });
    expect(result.status).toBe(TaskStatus.IN_PROGRESS);
    const saved = savedTasks.find((t) => t.status === TaskStatus.IN_PROGRESS);
    expect(saved).toBeTruthy();
    expect(saved.completedAt).toBeNull();
  });
});
