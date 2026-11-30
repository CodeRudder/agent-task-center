import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AgentsService } from '../../src/modules/agents/agents.service';
import { Agent, AgentStatus, AgentType } from '../../src/modules/agents/entities/agent.entity';

describe('AgentsService', () => {
  let service: AgentsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AgentsService,
        {
          provide: getRepositoryToken(Agent),
          useValue: {},
        },
        {
          // load-summary v2: DataSource注入(表名解析/tasks真源聚合)
          provide: DataSource,
          useValue: {
            getMetadata: () => ({ tableName: 'tasks' }),
            getRepository: () => ({ createQueryBuilder: () => ({}) }),
          },
        },
      ],
    }).compile();

    service = module.get<AgentsService>(AgentsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
