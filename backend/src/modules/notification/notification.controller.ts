import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Put,
  Param,
  Delete,
  Query,
  Request,
  ParseUUIDPipe,
  UseGuards,
  Sse,
  HttpCode,
  HttpStatus,
  Header,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { MessageEvent } from '@nestjs/common';
import { NotificationStreamService } from './notification-stream.service';
import {
  NotificationPreferencesDto,
} from './dto/notification.dto';
import { NotificationService } from './notification.service';
import { CreateNotificationDto, QueryNotificationDto, UpdateNotificationDto, MarkAsReadDto, PushNotificationDto } from './dto/notification.dto';
import { Notification } from './entities/notification.entity';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions as Permissions } from '../auth/decorators/permissions.decorator'; // theirs面: 本仓decorator导出名为RequirePermissions

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly notificationStreamService: NotificationStreamService,
  ) {}

  /**
   * v1.0.13 SSE批（T1-1传输层；scope稿md5 aebbb9f8会签）:
   * GET /notifications/stream — fetch-stream（FE fetch+ReadableStream，Authorization头鉴权）
   * - notification.created 纯失效信号 {id,type,createdAt}；heartbeat 20s；无replay
   * - SSE路由置于:路由之前声明（防参数吞并）
   */
  @Sse('stream')
  @Header('X-Accel-Buffering', 'no')
  @ApiOperation({ summary: 'Notification stream (SSE, fetch-stream auth)' })
  @ApiResponse({ status: 200, description: 'text/event-stream: notification.created | heartbeat' })
  stream(@Request() req: any): Observable<MessageEvent> {
    const userId = req.user.id as string;
    return new Observable<MessageEvent>((subscriber) => {
      let tornDown = false;
      const emit = (event: string, data: unknown) => {
        if (tornDown || subscriber.closed) {
          return;
        }
        subscriber.next({ event, data } as MessageEvent);
      };
      const unsubscribe = this.notificationStreamService.subscribe(
        userId,
        (signal) => emit('notification.created', signal),
      );
      const heartbeat = setInterval(
        () => emit('heartbeat', { ts: new Date().toISOString() }),
        20_000,
      );
      return () => {
        tornDown = true;
        clearInterval(heartbeat);
        unsubscribe();
      };
    });
  }

  // ===== v1.0.13 偏好存侧（T1-2；管道不接=v1.0.14激活）=====

  @Get('preferences')
  @ApiOperation({ summary: 'Get notification preferences (defaults when unset)' })
  @ApiResponse({ status: 200, description: 'Preferences retrieved (defaults if no row)' })
  async getPreferences(@Request() req: any): Promise<NotificationPreferencesDto> {
    return this.notificationService.getPreferences(req.user.id);
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Replace notification preferences (full-object PUT)' })
  @ApiResponse({ status: 200, description: 'Preferences saved' })
  @ApiResponse({ status: 400, description: 'Validation failed (whitelist/required/start==end/HH:mm)' })
  async updatePreferences(
    @Body() prefs: NotificationPreferencesDto,
    @Request() req: any,
  ): Promise<NotificationPreferencesDto> {
    return this.notificationService.updatePreferences(req.user.id, prefs);
  }

  @Get()
  @ApiOperation({ summary: 'Get all notifications for current agent' })
  @ApiResponse({
    status: 200,
    description:
      "Notifications retrieved successfully. Body: {items, total, page, pageSize} — page/pageSize echo the effective values (v1.0.23 F1, aligned with GET /tasks NPF-PG-1)",
  })
  async findAll(
    @Request() req: any,
    @Query() queryDto: QueryNotificationDto,
  ): Promise<{
    items: Notification[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    return this.notificationService.findAll(req.user.id, queryDto);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Get unread notification count' })
  @ApiResponse({ status: 200, description: 'Unread count retrieved successfully' })
  async getUnreadCount(@Request() req: any): Promise<{ count: number }> {
    const count = await this.notificationService.getUnreadCount(req.user.id);
    return { count };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get notification by ID' })
  @ApiResponse({ status: 200, description: 'Notification retrieved successfully' })
  @ApiResponse({ status: 404, description: 'Notification not found' })
  async findOne(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Request() req: any,
  ): Promise<Notification> {
    return this.notificationService.findOne(id, req.user.id);
  }

  @Post()
  @ApiOperation({ summary: 'Create a new notification' })
  @UseGuards(PermissionsGuard)
  @Permissions('notification:push')
  @ApiResponse({ status: 201, description: 'Notification created successfully' })
  async create(
    @Body() createNotificationDto: CreateNotificationDto,
  ): Promise<Notification> {
    return this.notificationService.create(createNotificationDto);
  }

  @Post('push')
  @ApiOperation({ summary: 'Push a notification to an agent' })
  @UseGuards(PermissionsGuard)
  @Permissions('notification:push')
  @ApiResponse({ status: 201, description: 'Notification pushed successfully' })
  async push(
    @Body() pushNotificationDto: PushNotificationDto,
    @Request() req: any,
  ): Promise<Notification> {
    return this.notificationService.push(pushNotificationDto, req.user.id);
  }

  @Post('read-all')
  @ApiOperation({ summary: 'Mark all notifications as read' })
  @ApiResponse({ status: 201, description: 'All notifications marked as read' })
  async markAllAsRead(
    @Request() req: any,
  ): Promise<{ count: number }> {
    return this.notificationService.markAllAsRead(req.user.id);
  }

  @Post('mark-read')
  @ApiOperation({ summary: 'Mark specific notifications as read' })
  @ApiResponse({ status: 201, description: 'Notifications marked as read' })
  async markAsRead(
    @Body() markAsReadDto: MarkAsReadDto,
    @Request() req: any,
  ): Promise<{ count: number }> {
    return this.notificationService.markAsRead(markAsReadDto.notificationIds, req.user.id);
  }

  @Post(':id/read')
  @ApiOperation({ summary: 'Mark notification as read' })
  @ApiResponse({ status: 201, description: 'Notification marked as read' })
  async markSingleAsRead(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Request() req: any,
  ): Promise<Notification> {
    return this.notificationService.update(id, { isRead: true, readAt: new Date() }, req.user.id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update notification' })
  @ApiResponse({ status: 200, description: 'Notification updated successfully' })
  async update(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() updateNotificationDto: UpdateNotificationDto,
    @Request() req: any,
  ): Promise<Notification> {
    return this.notificationService.update(id, updateNotificationDto, req.user.id);
  }

  @Delete()
  @ApiOperation({ summary: 'Delete multiple notifications' })
  @ApiResponse({ status: 200, description: 'Notifications deleted successfully' })
  async removeMany(
    @Body() body: { notificationIds?: string[] },
    @Request() req: any,
  ): Promise<{ count: number }> {
    // v1.0.14收尾批债②：空body/空数组→400（QA债②实证DELETE /notifications/空id+尾斜杠命中本路由→原TypeError 500）
    const ids = body?.notificationIds;
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new BadRequestException('notificationIds (non-empty array) is required');
    }
    return this.notificationService.removeMany(ids, req.user.id);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete notification (idempotent: unknown id still 204)' })
  @ApiResponse({ status: 204, description: 'Notification deleted (or already absent — idempotent)' })
  @ApiResponse({ status: 403, description: 'Notification exists but belongs to another user' })
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
    @Request() req: any,
  ): Promise<void> {
    return this.notificationService.remove(id, req.user.id);
  }
}
