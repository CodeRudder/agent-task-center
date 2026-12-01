import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TaskService } from '../src/modules/task/services/task.service';
import { Task } from '../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../src/modules/task/services/task-status-machine.service';
import { TaskStatus, TaskPriority } from '../src/modules/task/entities/task.entity';

// P1穿透修复回归: 校验必须落在 module/controller 实际绑定的 services/task.service
// (QA容器考古: 同名孤儿副本 task/task.service.ts 零引用, 本spec替代旧 test/task.service.spec.ts)
describe('TaskService.assignee integrity (LIVE service, Architect C ruling)', () => {
  let service: TaskService;
  const mockDataSource = { query: jest.fn(), transaction: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockDataSource.query.mockResolvedValue([{ ok: true }]);
    const module = await Test.createTestingModule({
      providers: [
        TaskService,
        { provide: getRepositoryToken(Task), useValue: { create: jest.fn((x) => x), save: jest.fn(async (x) => x), findOne: jest.fn(), update: jest.fn(), createQueryBuilder: jest.fn() } },
        { provide: getRepositoryToken(TaskStatusHistory), useValue: {} },
        { provide: TaskStatusMachineService, useValue: {} },
        { provide: DataSource, useValue: mockDataSource },
      ],
    }).compile();
    service = module.get(TaskService);
  });

  const AGENT = 'a0000000-0000-4000-8000-000000000001';

  it('should_400_when_assignee_missing_in_both_agents_and_users', async () => {
    mockDataSource.query.mockResolvedValue([{ ok: false }]);
    await expect(
      service.create({ title: 'x' } as any, AGENT),
    ).rejects.toThrow(BadRequestException);
    expect(mockDataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM agents'),
      [AGENT],
    );
  });

  it('should_pass_create_when_assignee_is_agent', async () => {
    const t = await service.create({ title: 'x', assigneeId: AGENT, status: TaskStatus.TODO, priority: TaskPriority.MEDIUM } as any, AGENT);
    expect(t.assigneeId).toBe(AGENT);
  });

  it('should_pass_create_when_assignee_is_user', async () => {
    const USER = 'd2000000-0000-4000-8000-000000000002';
    const t = await service.create({ title: 'x', assigneeId: USER, status: TaskStatus.TODO, priority: TaskPriority.MEDIUM } as any, USER);
    expect(t.assigneeId).toBe(USER);
  });

  it('should_validate_explicit_reassign_in_update_and_skip_null_unassign', async () => {
    const repo = { findOne: jest.fn().mockResolvedValue({ id: 't1', creatorId: AGENT, assigneeId: AGENT, deletedAt: null, version: 1 }), update: jest.fn().mockResolvedValue({ affected: 1 }), findOneOrFail: jest.fn().mockResolvedValue({ id: 't1' }), createQueryBuilder: jest.fn(() => ({ update: () => ({ set: () => ({ where: () => ({ execute: () => Promise.resolve({ affected: 1 }) }) }) }) })) };
    (service as any).taskRepository = repo;
    // 改派到不存在者 → 400
    mockDataSource.query.mockResolvedValue([{ ok: false }]);
    await expect(
      service.update('t1', { assigneeId: '99999999-9999-4999-8999-999999999999', expectedVersion: 1 } as any),
    ).rejects.toThrow(BadRequestException);
    // null=取消指派 → 不触发校验
    mockDataSource.query.mockClear();
    await expect(
      service.update('t1', { assigneeId: null, expectedVersion: 1 } as any),
    ).resolves.toBeTruthy();
    expect(mockDataSource.query).not.toHaveBeenCalled();
  });
});
