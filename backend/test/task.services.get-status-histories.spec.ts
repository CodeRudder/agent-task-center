import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import { TaskService } from '../src/modules/task/services/task.service';
import { Task } from '../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../src/modules/task/services/task-status-machine.service';

/**
 * BUG-V106-06 regression guard: getStatusHistories must NOT request the
 * non-existent `changer` relation (TypeORM throws -> endpoint 500).
 */
describe('should_not_request_nonexistent_changer_relation_when_listing_status_histories', () => {
  let service: TaskService;
  const findAndCount = jest.fn();

  beforeEach(async () => {
    findAndCount.mockReset();
    findAndCount.mockResolvedValue([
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
    ]);

    const moduleRef = await Test.createTestingModule({
      providers: [
        TaskService,
        { provide: getRepositoryToken(Task), useValue: {} },
        {
          provide: getRepositoryToken(TaskStatusHistory),
          useValue: { findAndCount },
        },
        { provide: TaskStatusMachineService, useValue: {} },
        { provide: DataSource, useValue: {} },
      ],
    }).compile();
    service = moduleRef.get(TaskService);
  });

  it('should_call_findAndCount_without_relations_and_map_flat_changer_columns', async () => {
    const result = await service.getStatusHistories('task-1', 1, 20);

    const args = findAndCount.mock.calls[0][0];
    expect(args.relations).toBeUndefined();

    expect(result.items).toHaveLength(1);
    expect(result.items[0].changerName).toBe('alice');
    expect(result.items[0].newStatus).toBe('in_progress');
    expect(result.total).toBe(1);
  });
});
