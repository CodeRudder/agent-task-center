import { Body, Controller, Get, Patch, Request, UseGuards } from '@nestjs/common';
import { ApiTokenGuard } from '../auth/guards/api-token.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AgentRateLimitGuard } from '../../common/guards/agent-rate-limit.guard';
import { AttachmentsService } from '../attachments/attachments.service';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Agent } from '../agents/entities/agent.entity';
import { AgentStats } from '../agents/entities/agent-stats.entity';

const SELF_STATUS_ALLOWED = ['idle', 'busy', 'offline'];

@Controller('agent/me')
@UseGuards(ApiTokenGuard, PermissionsGuard, AgentRateLimitGuard)
export class AgentMeController {
  constructor(
    @InjectRepository(Agent) private readonly agentRepo: Repository<Agent>,
    @InjectRepository(AgentStats) private readonly statsRepo: Repository<AgentStats>,
    private readonly attachments: AttachmentsService,
  ) {}

  @Get()
  async me(@Request() req) {
    const agent = await this.agentRepo.findOne({ where: { id: req.user.id } });
    if (!agent) return { success: false, error: { code: 'NOT_FOUND', message: 'Agent不存在' } };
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
        load: stats ? { active: stats.activeTasks ?? 0, completed: stats.completedTasks ?? 0 } : null,
        attachmentsStorageBytes: storageBytes,
      },
    };
  }

  @Patch('status')
  async updateStatus(@Request() req, @Body() body: { status?: string }) {
    if (!body?.status || !SELF_STATUS_ALLOWED.includes(body.status)) {
      return { success: false, error: { code: 'BAD_REQUEST', message: `status仅允许: ${SELF_STATUS_ALLOWED.join('/')}` } };
    }
    const agent = await this.agentRepo.findOne({ where: { id: req.user.id } });
    if (!agent) return { success: false, error: { code: 'NOT_FOUND', message: 'Agent不存在' } };
    agent.status = body.status as any;
    await this.agentRepo.save(agent);
    return { success: true, data: { id: agent.id, status: agent.status }, message: '状态已更新' };
  }
}
