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
  async findAll(
    @Query() query: QueryAgentDto,
  ): Promise<{ success: boolean; data: AgentListResponseDto; timestamp: string }> {
    const result = await this.agentsService.findAll(query);
    return {
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    };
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
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{ success: boolean; data: AgentResponseDto; timestamp: string }> {
    const result = await this.agentsService.findOne(id);
    return {
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    };
  }

  @Post()
  async create(
    @Body() createAgentDto: CreateAgentDto,
  ): Promise<{ success: boolean; data: AgentResponseDto; timestamp: string }> {
    const result = await this.agentsService.create(createAgentDto);
    return {
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    };
  }

  @Put(':id')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateAgentDto: UpdateAgentDto,
  ): Promise<{ success: boolean; data: AgentResponseDto; timestamp: string }> {
    const result = await this.agentsService.update(id, updateAgentDto);
    return {
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    };
  }

  // V5: API Token管理端点

  @Post(':id/api-token')
  async generateApiToken(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { expiresInDays?: number } = {},
  ): Promise<{
    success: boolean;
    data?: { token: string; keyId: string; expiresAt: string | null };
    error?: { code: string; message: string };
    message?: string;
    timestamp: string;
  }> {
    if (body?.expiresInDays !== undefined && ![7, 30, 90].includes(body.expiresInDays)) {
      return { success: false, error: { code: 'BAD_REQUEST', message: 'expiresInDays仅允许: 7/30/90' }, timestamp: new Date().toISOString() };
    }
    const generated = await this.apiTokenService.generateApiToken(id, body?.expiresInDays);
    return {
      success: true,
      data: {
        token: generated.token,
        keyId: generated.keyId,
        expiresAt: generated.expiresAt ? generated.expiresAt.toISOString() : null,
      },
      message: `API Token generated successfully (plaintext shown only once, expiry ${body?.expiresInDays === undefined ? 'permanent' : body.expiresInDays + 'd'})`,
      timestamp: new Date().toISOString(),
    };
  }

  @Delete(':id/api-token')
  @HttpCode(HttpStatus.OK)
  async revokeApiToken(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<{
    success: boolean;
    message: string;
    timestamp: string;
  }> {
    await this.apiTokenService.revokeApiToken(id);
    
    return {
      success: true,
      message: 'API Token revoked successfully',
      timestamp: new Date().toISOString(),
    };
  }

  @Post(':id/api-token/regenerate')
  async regenerateApiToken(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { expiresInDays?: number } = {},
  ): Promise<{
    success: boolean;
    data?: { token: string; keyId: string; expiresAt: string | null };
    error?: { code: string; message: string };
    message?: string;
    timestamp: string;
  }> {
    if (body?.expiresInDays !== undefined && ![7, 30, 90].includes(body.expiresInDays)) {
      return { success: false, error: { code: 'BAD_REQUEST', message: 'expiresInDays仅允许: 7/30/90' }, timestamp: new Date().toISOString() };
    }
    const generated = await this.apiTokenService.regenerateApiToken(id, body?.expiresInDays);
    
    return {
      success: true,
      data: {
        token: generated.token,
        keyId: generated.keyId,
        expiresAt: generated.expiresAt ? generated.expiresAt.toISOString() : null,
      },
      message: `API Token regenerated successfully (plaintext shown only once, expiry ${body?.expiresInDays === undefined ? 'permanent' : body.expiresInDays + 'd'})`,
      timestamp: new Date().toISOString(),
    };
  }
}
