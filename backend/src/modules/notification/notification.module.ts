import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationService } from './notification.service';
import { NotificationController } from './notification.controller';
import { Notification } from './entities/notification.entity';
import { UserNotificationPreferences } from './entities/user-notification-preferences.entity';
import { User } from '../user/entities/user.entity';
import { Agent } from '../agents/entities/agent.entity';
import { NotificationStreamService } from './notification-stream.service';

@Module({
  // v1.0.11批①: sender投影需User/Agent仓（六字段白名单出参）
  // v1.0.13: 偏好存表仓 + SSE连接注册表
  imports: [
    TypeOrmModule.forFeature([Notification, User, Agent, UserNotificationPreferences]),
  ],
  controllers: [NotificationController],
  providers: [NotificationService, NotificationStreamService],
  exports: [NotificationService],
})
export class NotificationModule {}
