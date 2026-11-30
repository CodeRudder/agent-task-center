import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentTasksController } from './agent-tasks.controller';
import { AgentCommentsController } from './agent-comments.controller';
import { AgentNotificationsController } from './agent-notifications.controller';
import { AgentMeController } from './agent-me.controller';
import { TaskModule } from '../task/task.module';
import { NotificationModule } from '../notification/notification.module';
import { CommentModule } from '../comment/comment.module';
import { AgentsModule } from '../agents/agents.module';
import { AttachmentsModule } from '../attachments/attachments.module';
import { Agent } from '../agents/entities/agent.entity';
import { AgentStats } from '../agents/entities/agent-stats.entity';

/**
 * V5 Agent API 装配模块
 * 路由前缀 agent/*，统一走 ApiTokenGuard（ADR-002）+ PermissionsGuard + AgentRateLimitGuard
 */
@Module({
  imports: [
    TaskModule,
    NotificationModule,
    CommentModule,
    AgentsModule,
    AttachmentsModule,
    TypeOrmModule.forFeature([Agent, AgentStats]),
  ],
  controllers: [AgentTasksController, AgentCommentsController, AgentNotificationsController, AgentMeController],
})
export class AgentApiModule {}
