import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DeepPartial } from 'typeorm';
import { Notification, NotificationType } from './entities/notification.entity';
import { CreateNotificationDto, QueryNotificationDto, PushNotificationDto } from './dto/notification.dto';
import { User } from '../user/entities/user.entity';
import { Agent } from '../agents/entities/agent.entity';
import { toUserSummary } from '../user/dto/user-summary.dto';
import { toAgentSummary } from '../agents/dto/agent-summary.dto';

@Injectable()
export class NotificationService {
  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Agent)
    private readonly agentRepository: Repository<Agent>,
  ) {}

  /**
   * v1.0.11批①: sender投影 — V108-03六字段白名单同形出参（PM开工令2026-12-04）
   * user域(senderUserId)→UserSummaryDto；agent域(senderAgentId)→AgentSummaryDto；
   * 双空=系统通知→null。键集纪律（architect注记b, 2026-12-04 20:00）：
   * raw senderUser关系键+senderUserId/senderAgentId裸列键零投放；
   * 裸列摘除仅作用响应对象（读路径无持久化；save/remove按主键工作, undefined属性不入UPDATE SET）。
   * P3候办（architect注记a）: v1.0.12卫生批改纯spread映射替代原位变异。
   */
  private projectSender(notification: Notification): Notification {
    if (notification.senderUser) {
      notification.sender = toUserSummary(notification.senderUser) as any;
    } else if (notification.sender) {
      notification.sender = toAgentSummary(notification.sender) as any;
    }
    delete (notification as any).senderUser;
    delete (notification as any).senderUserId;
    delete (notification as any).senderAgentId;
    return notification;
  }

  async create(createNotificationDto: CreateNotificationDto): Promise<Notification> {
    // DTO契约保持recipientId/senderId（admin API，agent域语义=原FK口径），内部映射双列（BUG-2026-12-04-02 schema）；push发起人=user域→sender_user_id（定稿v2）
    const { recipientId, senderId, ...rest } = createNotificationDto;
    const payload = {
      ...rest,
      recipientAgentId: recipientId,
      senderAgentId: senderId ?? null,
    } as DeepPartial<Notification>;
    const notification = this.notificationRepository.create(payload);
    return await this.notificationRepository.save(notification);
  }

  async findAll(
    userId: string,
    queryDto: QueryNotificationDto,
  ): Promise<{ items: Notification[]; total: number }> {
    const { status, type, page = 1, pageSize = 10 } = queryDto;

    const queryBuilder = this.notificationRepository
      .createQueryBuilder('notification')
      .where('notification.recipientUserId = :userId', { userId });

    // Filter by status
    if (status === 'read') {
      queryBuilder.andWhere('notification.isRead = :isRead', { isRead: true });
    } else if (status === 'unread') {
      queryBuilder.andWhere('notification.isRead = :isRead', { isRead: false });
    }

    // Filter by type
    if (type) {
      queryBuilder.andWhere('notification.type = :type', { type });
    }

    // Count total
    const total = await queryBuilder.getCount();

    // Get paginated results（sender双域关系预载→六字段投影, v1.0.11批①）
    const items = await queryBuilder
      .leftJoinAndSelect('notification.senderUser', 'senderUser')
      .leftJoinAndSelect('notification.sender', 'senderAgent')
      .orderBy('notification.createdAt', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getMany();

    return { items: items.map((n) => this.projectSender(n)), total };
  }

  async findOne(id: string, userId: string): Promise<Notification> {
    // v1.0.11批①: sender双域预载投影；raw recipient关系不再加载（列上recipientUserId已够鉴权, 六字段纪律）
    const notification = await this.notificationRepository.findOne({
      where: { id },
      relations: ['senderUser', 'sender', 'relatedTask'],
    });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    if (notification.recipientUserId !== userId) {
      throw new ForbiddenException('Access denied');
    }

    return this.projectSender(notification);
  }

  async update(
    id: string,
    updateNotificationDto: any,
    userId: string,
  ): Promise<Notification> {
    const notification = await this.findOne(id, userId);

    Object.assign(notification, updateNotificationDto);

    return await this.notificationRepository.save(notification);
  }

  async markAsRead(
    notificationIds: string[],
    userId: string,
  ): Promise<{ count: number }> {
    // Verify all notifications belong to the requesting user (定稿v2: 用户面)
    const notifications = await this.notificationRepository.find({
      where: { id: notificationIds as any },
    });

    const invalidIds = notifications
      .filter(n => n.recipientUserId !== userId)
      .map(n => n.id);

    if (invalidIds.length > 0) {
      throw new ForbiddenException(
        `Cannot mark notifications as read: ${invalidIds.join(', ')} do not belong to you`,
      );
    }

    const result = await this.notificationRepository.update(
      { id: notificationIds as any, isRead: false },
      { isRead: true, readAt: new Date() },
    );

    return { count: result.affected || 0 };
  }

  async markAllAsRead(userId: string): Promise<{ count: number }> {
    const result = await this.notificationRepository.update(
      { recipientUserId: userId, isRead: false },
      { isRead: true, readAt: new Date() },
    );

    return { count: result.affected || 0 };
  }

  async remove(id: string, userId: string): Promise<void> {
    const notification = await this.findOne(id, userId);
    await this.notificationRepository.remove(notification);
  }

  async removeMany(notificationIds: string[], userId: string): Promise<{ count: number }> {
    // Verify all notifications belong to the agent
    const notifications = await this.notificationRepository.find({
      where: { id: notificationIds as any },
    });

    const invalidIds = notifications
      .filter(n => n.recipientUserId !== userId)
      .map(n => n.id);

    if (invalidIds.length > 0) {
      throw new ForbiddenException(
        `Cannot delete notifications: ${invalidIds.join(', ')} do not belong to you`,
      );
    }

    const result = await this.notificationRepository.delete({
      id: notificationIds as any,
    });

    return { count: result.affected || 0 };
  }

  async getUnreadCount(userId: string): Promise<number> {
    return await this.notificationRepository.count({
      where: { recipientUserId: userId, isRead: false },
    });
  }

  async push(pushNotificationDto: PushNotificationDto, senderId: string): Promise<Notification> {
    const { recipientId, ...rest } = pushNotificationDto;
    const payload = {
      ...rest,
      recipientAgentId: recipientId,
      senderUserId: senderId,
    } as DeepPartial<Notification>;
    const notification = this.notificationRepository.create(payload);

    return await this.notificationRepository.save(notification);
  }

  async createTaskCreatedNotification(task: any): Promise<Notification> {
    const notification = this.notificationRepository.create({
      recipientUserId: task.creatorId,
      type: NotificationType.TASK_CREATED,
      title: 'New task created',
      content: `Task "${task.title}" has been created successfully.`,
      relatedTaskId: task.id,
    });

    return await this.notificationRepository.save(notification);
  }

  async createTaskAssignedNotification(task: any): Promise<Notification | null> {
    if (!task.assigneeId) {
      return null;
    }

    const notification = this.notificationRepository.create({
      recipientAgentId: task.assigneeId,
      type: NotificationType.TASK_ASSIGNED,
      title: 'New task assigned',
      content: `You have been assigned task "${task.title}".`,
      relatedTaskId: task.id,
    });

    return await this.notificationRepository.save(notification);
  }

  async createTaskCompletedNotification(task: any): Promise<Notification | null> {
    if (!task.creatorId) {
      return null;
    }

    const notification = this.notificationRepository.create({
      recipientUserId: task.creatorId,
      type: NotificationType.TASK_COMPLETED,
      title: 'Task completed',
      content: `Task "${task.title}" has been completed.`,
      relatedTaskId: task.id,
    });

    return await this.notificationRepository.save(notification);
  }

  async createCommentAddedNotification(comment: any): Promise<Notification | null> {
    if (!comment.task?.creatorId) {
      return null;
    }

    const notification = this.notificationRepository.create({
      recipientUserId: comment.task.creatorId,
      senderUserId: comment.authorId,
      type: NotificationType.COMMENT_ADDED,
      title: 'New comment added',
      content: `A new comment has been added to task "${comment.task.title}".`,
      relatedTaskId: comment.taskId,
      relatedCommentId: comment.id,
    });

    return await this.notificationRepository.save(notification);
  }

  /**
   * 创建@提及通知
   * @param comment 评论对象
   * @param mentionedUserId 被@的用户ID
   * @returns 创建的通知对象
   */
  async createCommentMentionNotification(
    comment: any,
    mentionedUserId: string,
  ): Promise<Notification> {
    const notification = this.notificationRepository.create({
      recipientUserId: mentionedUserId,
      senderUserId: comment.authorId,
      type: NotificationType.COMMENT_MENTION,
      title: 'You were mentioned in a comment',
      content: `You were mentioned in a comment on task "${comment.task?.title || 'Unknown task'}".`,
      relatedTaskId: comment.taskId,
      relatedCommentId: comment.id,
    });

    return await this.notificationRepository.save(notification);
  }

  /**
   * 创建评论回复通知
   * @param comment 回复评论对象
   * @param parentComment 父评论对象
   * @returns 创建的通知对象
   */
  async createCommentReplyNotification(
    comment: any,
    parentComment: any,
  ): Promise<Notification | null> {
    // 如果回复自己的评论，不发送通知
    if (comment.authorId === parentComment.authorId) {
      return null;
    }

    const notification = this.notificationRepository.create({
      recipientUserId: parentComment.authorId,
      senderUserId: comment.authorId,
      type: NotificationType.COMMENT_REPLY,
      title: 'Your comment received a reply',
      content: `Your comment on task "${comment.task?.title || 'Unknown task'}" received a reply.`,
      relatedTaskId: comment.taskId,
      relatedCommentId: comment.id,
    });

    return await this.notificationRepository.save(notification);
  }
}
