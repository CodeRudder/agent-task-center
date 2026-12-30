import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TaskService } from '../src/modules/task/services/task.service';
import { Task } from '../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../src/modules/task/services/task-status-machine.service';
import { TaskPriority, TaskStatus } from '../src/modules/task/entities/task.entity';

// BUG-V106-04: GET /tasks?priority=low was silently ignored — controller never
// declared the param and service.findAll had no priority branch (findIncremental did).
// These tests pin the service-level filter contract after the fix.
describe('TaskService.findAll priority filter (BUG-V106-04)', () => {
  let service: TaskService;
  let qb: {
    leftJoinAndSelect: jest.Mock;
    where: jest.Mock;
    andWhere: jest.Mock;
    orderBy: jest.Mock;
    skip: jest.Mock;
    take: jest.Mock;
    getManyAndCount: jest.Mock;
  };
  const mockDataSource = { query: jest.fn(), transaction: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn().mockResolvedValue([[{ id: 't1' }], 1]),
    };
    const module = await Test.createTestingModule({
      providers: [
        TaskService,
        {
          provide: getRepositoryToken(Task),
          useValue: {
            create: jest.fn((x) => x),
            save: jest.fn(async (x) => x),
            findOne: jest.fn(),
            update: jest.fn(),
            createQueryBuilder: jest.fn(() => qb),
          },
        },
        { provide: getRepositoryToken(TaskStatusHistory), useValue: {} },
        { provide: TaskStatusMachineService, useValue: {} },
        { provide: DataSource, useValue: mockDataSource },
      ],
    }).compile();
    service = module.get(TaskService);
  });

  it('should_filter_by_priority_when_provided', async () => {
    const res = await service.findAll({ priority: TaskPriority.LOW });
    expect(qb.andWhere).toHaveBeenCalledWith('task.priority = :priority', { priority: 'low' });
    // v1.0.21 C1: findAll响应回显page/pageSize（NPF-PG-1）+默认pageSize 20
    expect(res).toEqual({ items: [{ id: 't1' }], total: 1, page: 1, pageSize: 20 });
  });

  it('should_filter_by_priority_combined_with_status', async () => {
    await service.findAll({ status: TaskStatus.TODO, priority: TaskPriority.HIGH });
    const calls = qb.andWhere.mock.calls.map((c) => c[0]);
    expect(calls).toContain('task.status = :status');
    expect(calls).toContain('task.priority = :priority');
  });

  it('should_not_add_priority_condition_when_absent', async () => {
    await service.findAll({});
    const calls = qb.andWhere.mock.calls.map((c) => c[0]);
    expect(calls).not.toContain('task.priority = :priority');
  });
});
