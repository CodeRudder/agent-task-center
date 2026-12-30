import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, DeepPartial, In } from "typeorm";
import { Notification, NotificationType } from "./entities/notification.entity";
import {
  CreateNotificationDto,
  QueryNotificationDto,
  PushNotificationDto,
} from "./dto/notification.dto";
import { User } from "../user/entities/user.entity";
import { Agent } from "../agents/entities/agent.entity";
import { toUserSummary } from "../user/dto/user-summary.dto";
import { toAgentSummary } from "../agents/dto/agent-summary.dto";
import {
  NotificationStreamService,
  NotificationInvalidationSignal,
} from "./notification-stream.service";

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Agent)
    private readonly agentRepository: Repository<Agent>,
    private readonly streamService: NotificationStreamService,
  ) {}

  /**
   * v1.0.13 SSE批: 发布choke point（scope稿md5 aebbb9f8会签口径）
   * 所有通知创建唯一落库通道：save后按谓词 recipientUserId≠null 定向推
   * notification.created 纯失效信号 {id,type,createdAt}（零业务载荷，FE收到即refetch）。
   * agent域收件(recipientAgentId)不推用户流。
   *
   * v1.3 T1案b（PM 07:10令）：v1.0.15偏好过滤前置（shouldCreate谓词）随偏好链
   * 整体移除——migration 1000000000002/entity/repository/shouldCreate零残留，
   * 对齐武装树788096e口径；域断言守卫与SSE失效信号保留。
   */
  private async persistAndPublish(
    notification: DeepPartial<Notification>,
  ): Promise<Notification | null> {
    // 第一道守卫：v1.0.14 P1-recipient域断言（domain-normalization §2a，architect裁定a降级防御）
    // recipientUserId必须∈users.id域(=JWT sub域)；跨域(agent UUID等)→drop+log，不落库不fan-out。
    if (notification.recipientUserId) {
      const recipient = await this.userRepository.findOne({
        where: { id: notification.recipientUserId },
        select: ['id'],
      });
      if (!recipient) {
        this.logger.warn(
          `RECIPIENT_DOMAIN_DROP: recipientUserId=${notification.recipientUserId} type=${String(notification.type)} 非users.id域，拒绝落库`,
        );
        // 防御分支（正常流不可达——mention路径已上游400）；管道返回类型Notification|null已落，null直穿调用链（议形化落点，v1.0.15）
        return null;
      }
    }
    const saved = await this.notificationRepository.save(notification);
    if (saved.recipientUserId) {
      const signal: NotificationInvalidationSignal = {
        id: saved.id,
        type: saved.type,
        createdAt: saved.createdAt,
      };
      this.streamService.publishToUser(saved.recipientUserId, signal);
    }
    return saved;
  }

  /**
   * v1.0.11批①: sender投影 — V108-03六字段白名单同形出参（PM开工令2026-12-04）
   * user域(senderUserId)→UserSummaryDto；agent域(senderAgentId)→AgentSummaryDto；
   * 双空=系统通知→null。键集纪律（architect注记b, 2026-12-04 20:00）：
   * raw senderUser关系键+senderUserId/senderAgentId裸列键零投放；
   * 纯spread映射替代原位变异（注记a卫生批，PM令2026-12-05 14:31）:
   * 返回新投影副本，源实体零变异（sender不覆写/raw列不delete）——受管实体意外持久化风险根除。
   * 写路径（update/remove）已改为自行加载受管实体，不再消费本投影结果。
   */
  private projectSender(notification: Notification): Notification {
    const { senderUser, senderUserId, senderAgentId, ...rest } = notification;
    let sender = rest.sender ?? null;
    if (senderUser) {
      sender = toUserSummary(senderUser) as any;
    } else if (sender) {
      sender = toAgentSummary(sender) as any;
    }
    return { ...rest, sender } as Notification;
  }

  async create(
    createNotificationDto: CreateNotificationDto,
  ): Promise<Notification> {
    // DTO契约保持recipientId/senderId（admin API，agent域语义=原FK口径），内部映射双列（BUG-2026-12-04-02 schema）；push发起人=user域→sender_user_id（定稿v2）
    const { recipientId, senderId, ...rest } = createNotificationDto;
    const payload = {
      ...rest,
      recipientAgentId: recipientId,
      senderAgentId: senderId ?? null,
    } as DeepPartial<Notification>;
    const notification = this.notificationRepository.create(payload);
    return await this.persistAndPublish(notification);
  }

  async findAll(
    userId: string,
    queryDto: QueryNotificationDto,
  ): Promise<{ items: Notification[]; total: number }> {
    // v1.0.21 C1: 默认pageSize 10→20（统一契约）
    const { status, type, page = 1, pageSize = 20 } = queryDto;

    const queryBuilder = this.notificationRepository
      .createQueryBuilder("notification")
      .where("notification.recipientUserId = :userId", { userId });

    // Filter by status
    if (status === "read") {
      queryBuilder.andWhere("notification.isRead = :isRead", { isRead: true });
    } else if (status === "unread") {
      queryBuilder.andWhere("notification.isRead = :isRead", { isRead: false });
    }

    // Filter by type
    if (type) {
      queryBuilder.andWhere("notification.type = :type", { type });
    }

    // Count total
    const total = await queryBuilder.getCount();

    // Get paginated results（sender双域关系预载→六字段投影, v1.0.11批①）
    const items = await queryBuilder
      .leftJoinAndSelect("notification.senderUser", "senderUser")
      .leftJoinAndSelect("notification.sender", "senderAgent")
      .orderBy("notification.createdAt", "DESC")
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getMany();

    return { items: items.map((n) => this.projectSender(n)), total };
  }

  async findOne(id: string, userId: string): Promise<Notification> {
    // v1.0.11批①: sender双域预载投影；raw recipient关系不再加载（列上recipientUserId已够鉴权, 六字段纪律）
    const notification = await this.notificationRepository.findOne({
      where: { id },
      relations: ["senderUser", "sender", "relatedTask"],
    });

    if (!notification) {
      throw new NotFoundException("Notification not found");
    }

    if (notification.recipientUserId !== userId) {
      throw new ForbiddenException("Access denied");
    }

    return this.projectSender(notification);
  }

  async update(
    id: string,
    updateNotificationDto: any,
    userId: string,
  ): Promise<Notification> {
    // 注记a卫生批: findOne现返回纯投影副本（零实体变异），写路径自行加载受管实体
    const notification = await this.notificationRepository.findOne({
      where: { id },
      relations: ["senderUser", "sender", "relatedTask"],
    });
    if (!notification) {
      throw new NotFoundException("Notification not found");
    }
    if (notification.recipientUserId !== userId) {
      throw new ForbiddenException("Access denied");
    }

    Object.assign(notification, updateNotificationDto);

    return this.projectSender(
      await this.notificationRepository.save(notification),
    );
  }

  async markAsRead(
    notificationIds: string[],
    userId: string,
  ): Promise<{ count: number }> {
    // Verify all notifications belong to the requesting user (定稿v2: 用户面)
    // 同族修复(BUG-2026-12-06-01根因模式): In()谓词替代裸数组绑定
    const notifications = await this.notificationRepository.find({
      where: { id: In(notificationIds) },
    });

    const invalidIds = notifications
      .filter((n) => n.recipientUserId !== userId)
      .map((n) => n.id);

    if (invalidIds.length > 0) {
      throw new ForbiddenException(
        `Cannot mark notifications as read: ${invalidIds.join(", ")} do not belong to you`,
      );
    }

    const result = await this.notificationRepository.update(
      { id: In(notificationIds), isRead: false, recipientUserId: userId },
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
    // 注记a卫生批: 自行加载受管实体（findOne为纯投影副本，不可用于remove）
    const notification = await this.notificationRepository.findOne({
      where: { id },
    });
    // v1.0.13 P3-01幂等口径（终裁2026-12-06，随SSE批统一204）:
    // 不存在/已删除 → 静默返回（204），不抛404（防通知存在性探测）；RBAC 403语义保留
    if (!notification) {
      return;
    }
    if (notification.recipientUserId !== userId) {
      throw new ForbiddenException("Access denied");
    }
    await this.notificationRepository.remove(notification);
  }

  async removeMany(
    notificationIds: string[],
    userId: string,
  ): Promise<{ count: number }> {
    // BUG-2026-12-06-01(P1, QA矩阵实证22P02): uuid数组被误绑单参数——In()谓词修复；
    // 归属过滤保留原语义（仅对"存在但非本人"抛403，不存在id静默忽略）
    const notifications = await this.notificationRepository.find({
      where: { id: In(notificationIds) },
    });

    const invalidIds = notifications
      .filter((n) => n.recipientUserId !== userId)
      .map((n) => n.id);

    if (invalidIds.length > 0) {
      throw new ForbiddenException(
        `Cannot delete notifications: ${invalidIds.join(", ")} do not belong to you`,
      );
    }

    const result = await this.notificationRepository.delete({
      id: In(notificationIds),
      recipientUserId: userId,
    });

    return { count: result.affected || 0 };
  }

  async getUnreadCount(userId: string): Promise<number> {
    return await this.notificationRepository.count({
      where: { recipientUserId: userId, isRead: false },
    });
  }

  async push(
    pushNotificationDto: PushNotificationDto,
    senderId: string,
  ): Promise<Notification> {
    const { recipientId, ...rest } = pushNotificationDto;
    const payload = {
      ...rest,
      recipientAgentId: recipientId,
      senderUserId: senderId,
    } as DeepPartial<Notification>;
    const notification = this.notificationRepository.create(payload);

    return await this.persistAndPublish(notification);
  }

  /**
   * P2-7 (2026-12-30, PM令): sender双域解析 —— 评论通知作者身份可能是user或agent
   * （V5一等身份；Bug08Relax后comments.author_id可为agents.id），sender列必须按
   * 身份域分流: authorId∈users.id -> sender_user_id; ∈agents.id -> sender_agent_id;
   * 双不存在 -> 双空（系统通知语义，CK_notif_sender_atmost1允许）+log。
   * 修复P2-6④实证缺陷: 此前恒写senderUserId，agent UUID撞FK_notif_sender_user
   * -> QueryFailedError被comment.service吞 -> 通知静默丢失。
   */
  private async resolveSenderColumns(authorId: string): Promise<Partial<Notification>> {
    const asUser = await this.userRepository.findOne({ where: { id: authorId }, select: ['id'] });
    if (asUser) return { senderUserId: authorId };
    const asAgent = await this.agentRepository.findOne({ where: { id: authorId }, select: ['id'] });
    if (asAgent) return { senderAgentId: authorId };
    this.logger.warn(
      `SENDER_DOMAIN_UNKNOWN: authorId=${authorId} 非users/agents域，sender双空落库（系统通知语义）`,
    );
    return {};
  }

  async createCommentAddedNotification(
    comment: any,
  ): Promise<Notification | null> {
    if (!comment.task?.creatorId) {
      return null;
    }

    const sender = await this.resolveSenderColumns(comment.authorId);
    const notification = this.notificationRepository.create({
      recipientUserId: comment.task.creatorId,
      ...sender,
      type: NotificationType.COMMENT_ADDED,
      title: "New comment added",
      content: `A new comment has been added to task "${comment.task.title}".`,
      relatedTaskId: comment.taskId,
      relatedCommentId: comment.id,
    });

    return await this.persistAndPublish(notification);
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
    const sender = await this.resolveSenderColumns(comment.authorId);
    const notification = this.notificationRepository.create({
      recipientUserId: mentionedUserId,
      ...sender,
      type: NotificationType.COMMENT_MENTION,
      title: "You were mentioned in a comment",
      content: `You were mentioned in a comment on task "${comment.task?.title || "Unknown task"}".`,
      relatedTaskId: comment.taskId,
      relatedCommentId: comment.id,
    });

    return await this.persistAndPublish(notification);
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

    const sender = await this.resolveSenderColumns(comment.authorId);
    const notification = this.notificationRepository.create({
      recipientUserId: parentComment.authorId,
      ...sender,
      type: NotificationType.COMMENT_REPLY,
      title: "Your comment received a reply",
      content: `Your comment on task "${comment.task?.title || "Unknown task"}" received a reply.`,
      relatedTaskId: comment.taskId,
      relatedCommentId: comment.id,
    });

    return await this.persistAndPublish(notification);
  }
}
