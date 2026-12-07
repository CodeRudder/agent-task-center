import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AgentsService } from '../../src/modules/agents/agents.service';
import { Agent, AgentStatus, AgentType, AgentRole } from '../../src/modules/agents/entities/agent.entity';
import { Task } from '../../src/modules/task/entities/task.entity';

/**
 * W2-B1 覆盖率补齐: AgentsService CRUD/列表load填充/负载汇总（基线行覆盖25%）
 * 既有 agents.service.spec.ts 仅DI冒烟; 本文件聚焦业务分支, Mock双源(Agent repo + DataSource/Task repo)
 */
describe('AgentsService (CRUD + load)', () => {
  let svc: AgentsService;
  let agentRepo: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let taskQb: Record<string, jest.Mock>;
  let rawManyVal: any[];
  let rawOneVal: any;

  const mkAgent = (over: Partial<Agent> = {}): Agent =>
    ({
      id: 'ag1',
      name: 'dev1',
      type: AgentType.DEVELOPER,
      status: AgentStatus.ONLINE,
      maxConcurrentTasks: 3,
      tokenKeyId: null,
      apiTokenHash: null,
      apiTokenExpiresAt: null,
      lastApiAccessAt: null,
      role: AgentRole.WORKER,
      createdAt: new Date('2026-12-01T00:00:00Z'),
      updatedAt: new Date('2026-12-01T00:00:00Z'),
      ...over,
    }) as Agent;

  const taskLoadQb = (rawMany: any[] = rawManyVal, rawOne: any = rawOneVal) => {
    taskQb = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue(rawMany),
      getRawOne: jest.fn().mockResolvedValue(rawOne),
    };
    return taskQb;
  };

  beforeEach(async () => {
    agentRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((x) => ({ ...x, id: 'ag-new' })),
      save: jest.fn(async (x) => x),
      createQueryBuilder: jest.fn(),
    };
    rawManyVal = [];
    rawOneVal = {};
    taskLoadQb(); // 每用例预建干净qb, 防跨用例陈旧引用
    const dataSource = {
      getMetadata: jest.fn(() => ({ tableName: 'tasks' })),
      getRepository: jest.fn(() => ({ createQueryBuilder: () => taskLoadQb(rawManyVal, rawOneVal) })),
    };
    const module = await Test.createTestingModule({
      providers: [
        AgentsService,
        { provide: getRepositoryToken(Agent), useValue: agentRepo },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();
    svc = module.get(AgentsService);
    void Task;
  });

  describe('create', () => {
    it('should_force_status_offline_on_creation_regardless_of_dto', async () => {
      const result = await svc.create({ name: 'dev9', type: AgentType.DEVELOPER, status: AgentStatus.ONLINE } as any);
      expect(agentRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'dev9', status: AgentStatus.OFFLINE }),
      );
      expect(result.status).toBe(AgentStatus.OFFLINE);
    });

    it('should_expose_contract_fields_and_never_leak_hidden_columns', async () => {
      const result = await svc.create({ name: 'dev9', type: AgentType.QA } as any);
      expect(Object.keys(result).sort()).toEqual(
        [
          'id', 'name', 'type', 'status', 'maxConcurrentTasks', 'tokenKeyId',
          'apiTokenExpiresAt', 'lastApiAccessAt', 'role', 'createdAt', 'updatedAt',
        ].sort(),
      );
    });
  });

  describe('findAll', () => {
    it('should_apply_all_filters_and_paginate_when_query_full', async () => {
      const agents = [mkAgent()];
      const agentQb = {
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([agents, 1]),
      };
      agentRepo.createQueryBuilder.mockReturnValue(agentQb);
      rawManyVal = [{ agentId: 'ag1', currentTasks: 1 }];

      const result = await svc.findAll({ page: 2, limit: 5, status: AgentStatus.ONLINE, type: AgentType.DEVELOPER, search: 'dev' } as any);

      expect(agentQb.andWhere).toHaveBeenCalledWith('agent.status = :status', { status: AgentStatus.ONLINE });
      expect(agentQb.andWhere).toHaveBeenCalledWith('agent.type = :type', { type: AgentType.DEVELOPER });
      // BUG-V108-02: search收敛为name单列ILIKE
      expect(agentQb.andWhere).toHaveBeenCalledWith('agent.name ILIKE :search', { search: '%dev%' });
      expect(agentQb.skip).toHaveBeenCalledWith(5); // (2-1)*5
      expect(agentQb.take).toHaveBeenCalledWith(5);
      expect(result.total).toBe(1);
      expect(result.page).toBe(2);
      expect(result.limit).toBe(5);
    });

    it('should_fill_load_with_zero_defaults_when_agent_has_no_unfinished_tasks', async () => {
      const agents = [mkAgent()];
      const agentQb = {
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([agents, 1]),
      };
      agentRepo.createQueryBuilder.mockReturnValue(agentQb);
      rawManyVal = []; // 聚合查询无行

      const result = await svc.findAll({} as any);
      expect(result.items[0].load).toEqual({
        currentTasks: 0,
        maxConcurrentTasks: 3,
        loadPercentage: 0,
        status: AgentStatus.ONLINE,
      });
    });

    it('should_compute_load_percentage_clamped_at_100_when_overloaded', async () => {
      const agents = [mkAgent({ maxConcurrentTasks: 2 })];
      const agentQb = {
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([agents, 1]),
      };
      agentRepo.createQueryBuilder.mockReturnValue(agentQb);
      rawManyVal = [{ agentId: 'ag1', currentTasks: '5' }]; // 5/2=250% → 钳100

      const result = await svc.findAll({} as any);
      expect(result.items[0].load?.loadPercentage).toBe(100);
      expect(result.items[0].load?.currentTasks).toBe(5);
    });

    it('should_skip_load_aggregation_when_list_empty', async () => {
      const agentQb = {
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
      };
      agentRepo.createQueryBuilder.mockReturnValue(agentQb);

      const result = await svc.findAll({} as any);
      expect(result.items).toEqual([]);
      expect(taskQb.getRawMany).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('should_throw_404_when_agent_missing', async () => {
      const err = await svc.findOne('ghost').catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toContain('Agent with id ghost not found');
    });

    it('should_attach_real_load_and_statistics_stub_when_agent_found', async () => {
      agentRepo.findOne
        .mockResolvedValueOnce(mkAgent()) // findOne主体
        .mockResolvedValueOnce(mkAgent()); // calculateAgentLoad内回查
      rawOneVal = { currentTasks: '2' }; // per-agent聚合: 2/3

      const result = await svc.findOne('ag1');

      expect(result.load).toEqual({
        currentTasks: 2,
        maxConcurrentTasks: 3,
        loadPercentage: (2 / 3) * 100,
        status: AgentStatus.ONLINE,
      });
      expect(result.statistics).toEqual({
        totalTasks: 0, completedTasks: 0, acceptedTasks: 0,
        rejectedTasks: 0, avgCompletionTime: 0, successRate: 0,
      });
    });
  });

  describe('update', () => {
    it('should_merge_dto_and_save_without_load_recompute', async () => {
      agentRepo.findOne.mockResolvedValue(mkAgent());
      const result = await svc.update('ag1', { name: 'dev1-renamed', maxConcurrentTasks: 5 } as any);
      expect(agentRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'dev1-renamed', maxConcurrentTasks: 5 }),
      );
      expect(result.name).toBe('dev1-renamed');
      expect(result.load).toBeUndefined(); // update路径不重算load
    });

    it('should_throw_404_when_updating_missing_agent', async () => {
      const err = await svc.update('ghost', { name: 'x' } as any).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(agentRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('getLoadSummary', () => {
    it('should_count_status_buckets_and_clamped_avg_when_rows_present', async () => {
      const agentQb = {
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([
          { id: 'a', status: 'ONLINE', maxConcurrentTasks: 2, currentTasks: '1' }, // 50%
          { id: 'b', status: 'busy', maxConcurrentTasks: 4, currentTasks: '4' },   // 脏值小写→BUSY, 100%
          { id: 'c', status: 'OFFLINE', maxConcurrentTasks: 2, currentTasks: '0' }, // 0%
          { id: 'd', status: 'ONLINE', maxConcurrentTasks: 0, currentTasks: '1' }, // max=0 → 0%
        ]),
      };
      agentRepo.createQueryBuilder.mockReturnValue(agentQb);

      const result = await svc.getLoadSummary();

      expect(agentQb.leftJoin).toHaveBeenCalledWith(
        'tasks',
        'task',
        'task.assignee_id = agent.id AND task.status IN (:...unfinished)',
        { unfinished: ['todo', 'in_progress'] },
      );
      expect(result).toEqual({
        online: 2,
        offline: 1,
        busy: 1,
        totalAgents: 4,
        totalLoad: 6,
        avgLoadPercentage: (50 + 100 + 0 + 0) / 4,
      });
    });

    it('should_return_zeroed_summary_when_no_agents_exist', async () => {
      const agentQb = {
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([]),
      };
      agentRepo.createQueryBuilder.mockReturnValue(agentQb);

      const result = await svc.getLoadSummary();
      expect(result).toEqual({
        online: 0, offline: 0, busy: 0, totalAgents: 0, totalLoad: 0, avgLoadPercentage: 0,
      });
    });

    it('should_not_explode_when_row_status_or_max_is_null', async () => {
      const agentQb = {
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        getRawMany: jest.fn().mockResolvedValue([
          { id: 'a', status: null, maxConcurrentTasks: null, currentTasks: null },
        ]),
      };
      agentRepo.createQueryBuilder.mockReturnValue(agentQb);

      const result = await svc.getLoadSummary();
      expect(result.online).toBe(0);
      expect(result.offline).toBe(0);
      expect(result.busy).toBe(0);
      expect(result.totalLoad).toBe(0);
      expect(result.avgLoadPercentage).toBe(0);
    });
  });
});
