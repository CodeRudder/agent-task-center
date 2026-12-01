import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  HttpCode,
  HttpStatus,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AgentsService } from './agents.service';
import { ApiTokenService } from './services/api-token.service';
import {
  CreateAgentDto,
  UpdateAgentDto,
  QueryAgentDto,
  AgentResponseDto,
  AgentListResponseDto,
  AgentLoadSummaryResponseDto,
} from './dto';

@ApiBearerAuth()
@UseGuards(RolesGuard)
@Roles('admin')
@Controller('agents')
export class AgentsController {
  constructor(
    private readonly agentsService: AgentsService,
    private readonly apiTokenService: ApiTokenService,
  ) {}

  @Get()
  async findAll(@Query() query: QueryAgentDto): Promise<AgentListResponseDto> {
    // TD-005 A1: 返裸DTO, 全局envelope单层包装(勿手工双包)
    return this.agentsService.findAll(query);
  }

  @Get('load-summary')
  @ApiOperation({ summary: 'Agent负载汇总(V5.2 P0) - 状态分布+未完成任务聚合' })
  @ApiResponse({ status: 200, description: '负载汇总六字段', type: AgentLoadSummaryResponseDto })
  async getLoadSummary(): Promise<AgentLoadSummaryResponseDto> {
    // 路由必须声明在 @Get(':id') 之前 - 否则被 ParseUUIDPipe 吞成 400
    // 直接返回对象: 全局envelope单层包装(TD-005纪律, 勿手工双包)
    return this.agentsService.getLoadSummary();
  }

  @Get(':id')
  async findOne(@Param('id', ParseUUIDPipe) id: string): Promise<AgentResponseDto> {
    // TD-005 A1: 返裸DTO, 全局envelope单层包装(勿手工双包)
    return this.agentsService.findOne(id);
  }

  @Post()
  async create(@Body() createAgentDto: CreateAgentDto): Promise<AgentResponseDto> {
    // TD-005 A1: 返裸DTO, 全局envelope单层包装(勿手工双包)
    return this.agentsService.create(createAgentDto);
  }

  @Put(':id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateAgentDto: UpdateAgentDto,
  ): Promise<AgentResponseDto> {
    // TD-005 A1: 返裸DTO, 全局envelope单层包装(勿手工双包)
    return this.agentsService.update(id, updateAgentDto);
  }

  // V5: API Token管理端点

  @Post(':id/api-token')
  async generateApiToken(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { expiresInDays?: number } = {},
  ): Promise<{ token: string; keyId: string; expiresAt: string | null }> {
    if (body?.expiresInDays !== undefined && ![7, 30, 90].includes(body.expiresInDays)) {
      // TD-005 A2: 错误契约归一 — 禁手工200包错, 走HttpException->全局filter统一错误体
      throw new BadRequestException('expiresInDays仅允许: 7/30/90');
    }
    const generated = await this.apiTokenService.generateApiToken(id, body?.expiresInDays);
    // TD-005 A1: 返裸载荷, 全局envelope单层包装(勿手工双包)
    return {
      token: generated.token,
      keyId: generated.keyId,
      expiresAt: generated.expiresAt ? generated.expiresAt.toISOString() : null,
    };
  }

  @Delete(':id/api-token')
  @HttpCode(HttpStatus.OK)
  async revokeApiToken(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ message: string }> {
    await this.apiTokenService.revokeApiToken(id);

    // TD-005 A1: 返裸载荷, 全局envelope单层包装(勿手工双包)
    return { message: 'API Token revoked successfully' };
  }

  @Post(':id/api-token/regenerate')
  async regenerateApiToken(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { expiresInDays?: number } = {},
  ): Promise<{ token: string; keyId: string; expiresAt: string | null }> {
    if (body?.expiresInDays !== undefined && ![7, 30, 90].includes(body.expiresInDays)) {
      // TD-005 A2: 错误契约归一 — 禁手工200包错, 走HttpException->全局filter统一错误体
      throw new BadRequestException('expiresInDays仅允许: 7/30/90');
    }
    const generated = await this.apiTokenService.regenerateApiToken(id, body?.expiresInDays);

    // TD-005 A1: 返裸载荷, 全局envelope单层包装(勿手工双包)
    return {
      token: generated.token,
      keyId: generated.keyId,
      expiresAt: generated.expiresAt ? generated.expiresAt.toISOString() : null,
    };
  }
}
