import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AgentsService } from '../../src/modules/agents/agents.service';
import { Agent } from '../../src/modules/agents/entities/agent.entity';

/**
 * BUG-V108-02 回归锁: GET /agents?search=X 曾全量500
 * 根因: findAll ILIKE引用不存在的agent.description列(entity零此字段)
 * 修复: 收敛为agent.name单列ILIKE — 断言SQL片段永不再引用description
 */
describe('AgentsService findAll search (BUG-V108-02)', () => {
  let service: AgentsService;
  const andWhere = jest.fn();
  const qb = {
    andWhere,
    where: jest.fn(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        AgentsService,
        { provide: getRepositoryToken(Agent), useValue: { createQueryBuilder: () => qb } },
        { provide: DataSource, useValue: { getMetadata: () => ({ tableName: 'tasks' }), getRepository: () => ({ createQueryBuilder: () => ({}) }) } },
      ],
    }).compile();
    service = module.get(AgentsService);
  });

  it('should_ilike_name_only_when_search_provided', async () => {
    await service.findAll({ search: 'FE' });
    const calls = andWhere.mock.calls.map((c) => c[0] as string);
    const searchCall = calls.find((sql) => sql.includes('ILIKE'));
    expect(searchCall).toBe('agent.name ILIKE :search');
    expect(searchCall).not.toContain('description');
  });

  it('should_not_reference_description_column_when_any_search', async () => {
    await service.findAll({ search: '日本語タスク' });
    expect(andWhere.mock.calls.some((c) => String(c[0]).includes('description'))).toBe(false);
  });
});
