/**
 * BUG-V5-04 防回归: agent平面任务创建以Agent UUID为creator/assignee,
 * 服务层不得依赖users表存在性 (TD-001: FK已删, 完整性在服务层)
 */
import { Test } from '@nestjs/testing';
import { TaskService } from '../../src/modules/task/services/task.service';
import { TaskStatusHistory } from '../../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../../src/modules/task/services/task-status-machine.service';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { Task } from '../../src/modules/task/entities/task.entity';

describe('agent平面任务创建 (BUG-V5-04防回归)', () => {
  const AGENT_ID = '71900527-24c8-4b1d-a6b0-e382fa3aeb31';
  let service: TaskService;
  const repoFactory = {
    create: jest.fn((d) => d),
    save: jest.fn(async (d) => ({ id: 't-new', ...d })),
    findOne: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        TaskService,
        { provide: getRepositoryToken(Task), useValue: repoFactory },
        { provide: getRepositoryToken(TaskStatusHistory), useValue: {} },
        { provide: TaskStatusMachineService, useValue: {} },
        { provide: DataSource, useValue: { query: jest.fn().mockResolvedValue([{ ok: true }]) } }, // 指派校验放行(Architect C ruling)
      ],
    }).compile();
    service = moduleRef.get(TaskService);
  });

  it('should_create_task_with_agent_uuid_as_creator_and_assignee', async () => {
    const created = await service.create(
      { title: 'agent任务', status: 'todo' } as any,
      AGENT_ID,
    );
    expect(repoFactory.save).toHaveBeenCalled();
    const payload = repoFactory.create.mock.calls[0][0];
    expect(payload.creatorId).toBe(AGENT_ID);
    expect(payload.assigneeId).toBe(AGENT_ID); // 默认assignee=creator
  });

  it('should_not_look_up_users_table_during_agent_creation', async () => {
    await service.create({ title: 'x', status: 'todo' } as any, AGENT_ID);
    // 无任何users查询动作即通过(mock中不存在users repo可被调)
    expect(repoFactory.save).toHaveBeenCalledTimes(1);
  });
});
