import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { Agent, AgentStatus } from './entities/agent.entity';
import { Task } from '../task/entities/task.entity';
import {
  CreateAgentDto,
  UpdateAgentDto,
  QueryAgentDto,
  AgentResponseDto,
  AgentListResponseDto,
  AgentLoadDto,
  AgentStatisticsDto,
  AgentLoadSummaryResponseDto,
} from './dto';

@Injectable()
export class AgentsService {
  constructor(
    @InjectRepository(Agent)
    private agentRepository: Repository<Agent>,
    private readonly dataSource: DataSource,
  ) {}

  async create(createAgentDto: CreateAgentDto): Promise<AgentResponseDto> {
    const agent = this.agentRepository.create({
      ...createAgentDto,
      status: AgentStatus.OFFLINE,
    });

    const saved = await this.agentRepository.save(agent);
    return this.toResponseDto(saved);
  }

  async findAll(query: QueryAgentDto): Promise<AgentListResponseDto> {
    const { page = 1, limit = 10, status, type, search } = query;

    const qb = this.agentRepository.createQueryBuilder('agent');

    if (status) {
      qb.andWhere('agent.status = :status', { status });
    }

    if (type) {
      qb.andWhere('agent.type = :type', { type });
    }

    if (search) {
      // BUG-V108-02: agent.description列不存在(entity无此字段)致search全量500 — 收敛为name单列ILIKE
      qb.andWhere('agent.name ILIKE :search', { search: `%${search}%` });
    }

    qb.orderBy('agent.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [items, total] = await qb.getManyAndCount();

    return {
      items: await this.toListResponseDtos(items),
      total,
      page,
      limit,
    };
  }

  /** 列表项真实load填充: 单次聚合查询(防N+1, spec v2第5条) */
  private async toListResponseDtos(agents: Agent[]): Promise<AgentResponseDto[]> {
    if (agents.length === 0) return [];
    const ids = agents.map((a) => a.id);
    const rows = await this.dataSource
      .getRepository(Task)
      .createQueryBuilder('task')
      .select('task.assignee_id', 'agentId')
      .addSelect('COUNT(task.id)', 'currentTasks')
      .where('task.assignee_id IN (:...ids) AND task.status IN (:...unfinished)', {
        ids,
        unfinished: AgentsService.UNFINISHED_STATUSES,
      })
      .groupBy('task.assignee_id')
      .getRawMany();
    const loadByAgent = new Map<string, number>(
      rows.map((r: any) => [r.agentId, Number(r.currentTasks) || 0]),
    );
    return agents.map((agent) => {
      const dto = this.toResponseDto(agent);
      dto.load = {
        currentTasks: loadByAgent.get(agent.id) ?? 0,
        maxConcurrentTasks: agent.maxConcurrentTasks,
        loadPercentage: this.loadPercentage(
          loadByAgent.get(agent.id) ?? 0,
          agent.maxConcurrentTasks,
        ),
        status: agent.status,
      };
      return dto;
    });
  }

  async findOne(id: string): Promise<AgentResponseDto> {
    const agent = await this.agentRepository.findOne({ where: { id } });

    if (!agent) {
      throw new NotFoundException(`Agent with id ${id} not found`);
    }

    const response = this.toResponseDto(agent);
    
    response.load = await this.calculateAgentLoad(id);
    response.statistics = await this.getAgentStatistics(id);

    return response;
  }

  async update(
    id: string,
    updateAgentDto: UpdateAgentDto,
  ): Promise<AgentResponseDto> {
    const agent = await this.agentRepository.findOne({ where: { id } });

    if (!agent) {
      throw new NotFoundException(`Agent with id ${id} not found`);
    }

    Object.assign(agent, updateAgentDto);
    const saved = await this.agentRepository.save(agent);

    return this.toResponseDto(saved);
  }

  private toResponseDto(agent: Agent): AgentResponseDto {
    return {
      id: agent.id,
      name: agent.name,
      type: agent.type,
      status: agent.status,
      maxConcurrentTasks: agent.maxConcurrentTasks,
      tokenKeyId: agent.tokenKeyId,
      apiTokenExpiresAt: agent.apiTokenExpiresAt,
      lastApiAccessAt: agent.lastApiAccessAt,
      role: agent.role,
      createdAt: agent.createdAt,
      updatedAt: agent.updatedAt,
    };
  }

  /**
   * V5.2 P0: Agent负载汇总 (Architect spec v2 2026-12-01, 后端对齐前端契约 types/agent.ts)
   * DB级单查询聚合(agents LEFT JOIN 未完成任务), 勿先拉全量再算。
   * v2口径: currentTaskCount=未完成task数(status∈todo/in_progress);
   * loadPercentage=min(current/max×100, 100); avgLoadPercentage=钳后均值。
   * 控制器直接返回本对象 - 全局envelope单层包装(TD-005纪律, 勿手工双包)。
   */
  async getLoadSummary(): Promise<AgentLoadSummaryResponseDto> {
    const rows = await this.loadAggregateRows();

    let online = 0;
    let offline = 0;
    let busy = 0;
    let totalLoad = 0;
    let loadPercentageSum = 0;

    for (const row of rows) {
      const current = Number(row.currentTasks) || 0;
      // 防御性归一: 存量脏值小写status(旧路径写入)不得撕裂不变式
      const status = String(row.status ?? '').toUpperCase();
      if (status === 'ONLINE') online++;
      else if (status === 'OFFLINE') offline++;
      else if (status === 'BUSY') busy++;
      totalLoad += current;
      loadPercentageSum += this.loadPercentage(current, Number(row.maxConcurrentTasks) || 0);
    }

    const totalAgents = rows.length;
    return {
      online,
      offline,
      busy,
      totalAgents,
      totalLoad,
      avgLoadPercentage: totalAgents > 0 ? loadPercentageSum / totalAgents : 0,
    };
  }

  /** v2口径: 未完成=todo/in_progress; 钳100防超载爆炸 */
  private static readonly UNFINISHED_STATUSES = ['todo', 'in_progress'];

  private loadPercentage(current: number, max: number): number {
    if (max <= 0) return 0;
    return Math.min((current / max) * 100, 100);
  }

  /** agents LEFT JOIN 未完成任务 的DB级per-agent聚合(单查询, N+1防线) */
  private async loadAggregateRows(): Promise<any[]> {
    return this.agentRepository
      .createQueryBuilder('agent')
      .leftJoin(
        this.taskTableName,
        'task',
        'task.assignee_id = agent.id AND task.status IN (:...unfinished)',
        { unfinished: AgentsService.UNFINISHED_STATUSES },
      )
      .select('agent.id', 'id')
      .addSelect('agent.status', 'status')
      .addSelect('agent.max_concurrent_tasks', 'maxConcurrentTasks')
      .addSelect('COUNT(task.id)', 'currentTasks')
      .groupBy('agent.id')
      .getRawMany();
  }

  /** 从聚合行构造per-agent load DTO(钳后百分比) */
  private loadDtoFromRow(row: any, agentStatus: AgentStatus): AgentLoadDto {
    const current = Number(row.currentTasks) || 0;
    const max = Number(row.maxConcurrentTasks) || 0;
    return {
      currentTasks: current,
      maxConcurrentTasks: max,
      loadPercentage: this.loadPercentage(current, max),
      status: agentStatus,
    };
  }

  private get taskTableName(): string {
    // resolve real table name from entity metadata (avoid hardcoded plural guess)
    return this.dataSource.getMetadata(Task).tableName;
  }

  private async calculateAgentLoad(agentId: string, agent?: Agent): Promise<AgentLoadDto> {
    // v2真源化: 出生即死stub(硬编码全0, a835870起) -> tasks实时聚合
    const entity = agent ?? (await this.agentRepository.findOne({ where: { id: agentId } }));
    if (!entity) {
      throw new NotFoundException(`Agent with id ${agentId} not found`);
    }
    const row = await this.taskRepositoryForLoad()
      .createQueryBuilder('task')
      .select('COUNT(task.id)', 'currentTasks')
      .where('task.assignee_id = :agentId AND task.status IN (:...unfinished)', {
        agentId,
        unfinished: AgentsService.UNFINISHED_STATUSES,
      })
      .getRawOne();
    return this.loadDtoFromRow(
      { ...row, maxConcurrentTasks: entity.maxConcurrentTasks },
      entity.status,
    );
  }

  private taskRepositoryForLoad() {
    return this.dataSource.getRepository(Task);
  }

  private async getAgentStatistics(
    agentId: string,
  ): Promise<AgentStatisticsDto> {
    return {
      totalTasks: 0,
      completedTasks: 0,
      acceptedTasks: 0,
      rejectedTasks: 0,
      avgCompletionTime: 0,
      successRate: 0,
    };
  }
}
