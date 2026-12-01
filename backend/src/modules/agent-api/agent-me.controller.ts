import { Body, Controller, Get, Patch, Request, UseGuards , BadRequestException, NotFoundException } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { ApiTokenGuard } from '../auth/guards/api-token.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AgentRateLimitGuard } from '../../common/guards/agent-rate-limit.guard';
import { AttachmentsService } from '../attachments/attachments.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Agent } from '../agents/entities/agent.entity';
import { AgentStats } from '../agents/entities/agent-stats.entity';

// PRD语义入参 -> entity枚举值(AgentStatus=ONLINE/OFFLINE/BUSY大写)
// 防pg枚举违规500(Architect Review P1必修): 'idle'即非忙非离线的在线待命态
const SELF_STATUS_MAP: Record<string, string> = {
  idle: 'ONLINE',
  busy: 'BUSY',
  offline: 'OFFLINE',
};

@Public()
@Controller('agent/me')
@UseGuards(ApiTokenGuard, PermissionsGuard, AgentRateLimitGuard)
export class AgentMeController {
  constructor(
    @InjectRepository(Agent) private readonly agentRepo: Repository<Agent>,
    @InjectRepository(AgentStats) private readonly statsRepo: Repository<AgentStats>,
    private readonly attachments: AttachmentsService,
  ) {}

  @Get()
  async me(@Request() req: any) {
    const agent = await this.agentRepo.findOne({ where: { id: req.user.id } });
    // 邻居债并入(Architect批准): 200+body-error -> HTTP 404
    if (!agent) throw new NotFoundException('Agent不存在');
    const stats = await this.statsRepo.findOne({ where: { agentId: agent.id } });
    const storageBytes = await this.attachments.agentUsage(agent.id);
    return {
      success: true,
      data: {
        id: agent.id,
        name: agent.name,
        type: agent.type,
        status: agent.status,
        role: agent.role,
        maxConcurrentTasks: agent.maxConcurrentTasks,
        lastApiAccessAt: agent.lastApiAccessAt,
        load: stats ? { total: stats.totalTasks ?? 0, completed: stats.completedTasks ?? 0 } : null,
        attachmentsStorageBytes: storageBytes,
      },
    };
  }

  @Patch('status')
  async updateStatus(@Request() req: any, @Body() body: { status?: string }) {
    // P3卫生件(backlog#3a): 非法/空status从200+body-error归一为HTTP 400/404(全局过滤器envelope)
    if (!body?.status || !(body.status in SELF_STATUS_MAP)) {
      throw new BadRequestException(`status仅允许: ${Object.keys(SELF_STATUS_MAP).join('/')}`);
    }
    const agent = await this.agentRepo.findOne({ where: { id: req.user.id } });
    if (!agent) throw new NotFoundException('Agent不存在');
    agent.status = SELF_STATUS_MAP[body.status] as any;
    await this.agentRepo.save(agent);
    return { success: true, data: { id: agent.id, status: agent.status }, message: '状态已更新' };
  }
}
