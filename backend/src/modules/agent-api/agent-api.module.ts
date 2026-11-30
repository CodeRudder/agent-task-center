import { Module } from '@nestjs/common';
import { AgentTasksController } from './agent-tasks.controller';
import { AgentCommentsController } from './agent-comments.controller';
import { AgentNotificationsController } from './agent-notifications.controller';
import { TaskModule } from '../task/task.module';
import { NotificationModule } from '../notification/notification.module';
import { CommentModule } from '../comment/comment.module';
import { AgentsModule } from '../agents/agents.module';

/**
 * V5 Agent API 装配模块
 * 路由前缀 agent/*，统一走 ApiTokenGuard（ADR-002）+ PermissionsGuard
 */
@Module({
  imports: [TaskModule, NotificationModule, CommentModule, AgentsModule],
  controllers: [AgentTasksController, AgentCommentsController, AgentNotificationsController],
})
export class AgentApiModule {}
