import {
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { AgentsService } from '../agents/agents.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
// C-4: def1(agent.dto)死副本已删 — 统一引barrel(=query-agent.dto def2正本)
import { QueryAgentDto } from '../agents/dto';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
// BUG-V108-01: @Roles('admin')收紧 — 配对前置已满足(FE @54f0599 /admin/agents调用者归零, 不切换不收紧闭环)
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class AdminController {
  constructor(private readonly agentsService: AgentsService) {}

  @Get('agents')
  @ApiOperation({ summary: 'Get all agents (admin compatibility endpoint)' })
  async getAgents(@Query() query: QueryAgentDto) {
    // TD-005 A8: 返裸DTO, 全局envelope单层包装(勿手工双包) — 附录A裁定8路由收敛
    return this.agentsService.findAll(query);
  }
}
