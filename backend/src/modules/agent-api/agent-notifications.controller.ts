import { Public } from '../../common/decorators/public.decorator';
import { AgentRateLimitGuard } from '../../common/guards/agent-rate-limit.guard';
import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
  Request,

} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { ApiTokenGuard } from '../auth/guards/api-token.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { NotificationService } from '../notification/notification.service';
import {
  QueryAgentNotificationsDto,
  MarkNotificationsReadDto,
} from './dto/agent-notification.dto';

@ApiTags('agent/notifications')
@ApiBearerAuth()
@Public()
@Controller('agent/notifications')
@UseGuards(ApiTokenGuard, PermissionsGuard, AgentRateLimitGuard)
export class AgentNotificationsController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  @RequirePermissions('notification:read')
  @ApiOperation({ summary: 'Agent获取通知列表' })
  @ApiResponse({ status: 200, description: '返回通知列表' })
  @ApiResponse({ status: 401, description: '未授权' })
  async getNotifications(
    @Query() query: QueryAgentNotificationsDto,
    @Request() req,
  ) {
    const { type, unreadOnly, page = 1, pageSize = 20 } = query;

    // theirs service: SQL级过滤+分页 (findAll)
    const { items, total } = await this.notificationService.findAll(
      req.user.id,
      {
        type,
        status: unreadOnly ? 'unread' : undefined,
        page,
        pageSize,
      } as any,
    );

    return {
      success: true,
      data: {
        items,
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.ceil(total / pageSize),
        },
      },
    };
  }

  @Post('read')
  @RequirePermissions('notification:read')
  @ApiOperation({ summary: 'Agent标记通知已读' })
  @ApiResponse({ status: 200, description: '已标记为已读' })
  @ApiResponse({ status: 401, description: '未授权' })
  async markAsRead(
    @Body() markReadDto: MarkNotificationsReadDto,
    @Request() req,
  ) {
    const { notificationIds, markAll } = markReadDto;

    if (markAll) {
      // theirs service: markAllAsRead 原子批量
      await this.notificationService.markAllAsRead(req.user.id);

      return {
        success: true,
        message: '所有通知已标记为已读',
      };
    } else if (notificationIds && notificationIds.length > 0) {
      // theirs签名: markAsRead(ids[], agentId)
      await this.notificationService.markAsRead(notificationIds, req.user.id);

      return {
        success: true,
        message: '指定通知已标记为已读',
      };
    }

    return {
      success: false,
      error: {
        code: 'BAD_REQUEST',
        message: '请提供notificationIds或设置markAll为true',
      },
    };
  }
}
