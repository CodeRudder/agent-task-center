import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Optional,
  Logger,
} from "@nestjs/common";
import { InjectRedis } from "@nestjs-modules/ioredis";
import Redis from "ioredis";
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
import { UserNotificationPreferences } from "./entities/user-notification-preferences.entity";
import {
  NotificationPreferencesDto,
  TypePrefsDto,
  DEFAULT_NOTIFICATION_PREFERENCES,
} from "./dto/notification.dto";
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
    @InjectRepository(UserNotificationPreferences)
    private readonly preferencesRepository: Repository<UserNotificationPreferences>,
    private readonly streamService: NotificationStreamService,
    /** v1.0.15管道批（ADR-017§3）：可选注入，Redis不可用时静默降级DB直查（api-token.service同模式） */
    @Optional()
    @InjectRedis()
    private readonly redis: Redis | null,
  ) {}

  /** v1.0.15管道批（ADR-017§3）：偏好缓存key前缀与TTL（读多写少，PUT直写） */
  private static readonly PREFS_CACHE_PREFIX = "notif:prefs:";
  private static readonly PREFS_CACHE_TTL_SECONDS = 300;

  /** 缓存序列化唯一口径：回源回填与PUT直写同形，防读写脏分歧（会签承诺） */
  private serializePrefsForCache(typePrefs: TypePrefsDto): string {
    return JSON.stringify({ typePrefs });
  }

  private parsePrefsFromCache(raw: string): TypePrefsDto | null {
    try {
      const parsed = JSON.parse(raw) as { typePrefs?: TypePrefsDto } | null;
      if (
        !parsed ||
        typeof parsed.typePrefs !== "object" ||
        parsed.typePrefs === null
      ) {
        return null;
      }
      return parsed.typePrefs;
    } catch {
      return null; // 脏数据视同miss，回源DB
    }
  }

  /**
   * v1.0.15管道批（ADR-017§1/§2/§3）: 生成侧偏好谓词
   * - type开关false→false（跳过create，业务模块零改动）
   * - 无偏好行=默认全true（getPreferences默认语义同源，老用户零感知）
   * - Redis命中直读；miss回源DB并回填TTL 300s；Redis异常静默回源DB（可用性>性能）
   */
  private async shouldCreate(
    userId: string,
    type: NotificationType,
  ): Promise<boolean> {
    const cacheKey = `${NotificationService.PREFS_CACHE_PREFIX}${userId}`;
    let typePrefs: TypePrefsDto | null = null;

    try {
      const cached = this.redis ? await this.redis.get(cacheKey) : null;
      if (cached) {
        typePrefs = this.parsePrefsFromCache(cached);
      }
    } catch {
      // Redis读异常→降级DB（不阻断生成）
    }

    if (!typePrefs) {
      typePrefs = (await this.getPreferences(userId)).typePrefs; // 无行→默认全true（§2默认放行）
      try {
        if (this.redis) {
          await this.redis.setex(
            cacheKey,
            NotificationService.PREFS_CACHE_TTL_SECONDS,
            this.serializePrefsForCache(typePrefs),
          );
        }
      } catch {
        // 回填写缓存失败不影响判定（下次miss再回源）
      }
    }

    return typePrefs[type] !== false; // 键缺失视同开启（新枚举位前向兼容）
  }

  /**
   * v1.0.13 SSE批: 发布choke point（scope稿md5 aebbb9f8会签口径）
   * 所有通知创建唯一落库通道：save后按谓词 recipientUserId≠null 定向推
   * notification.created 纯失效信号 {id,type,createdAt}（零业务载荷，FE收到即refetch）。
   * agent域收件(recipientAgentId)不推用户流。
   *
   * v1.0.15管道批（ADR-017 v1.2 md5 3987b76b会签链，PM 04:45特批令）:
   * 生成侧偏好过滤前置——recipientUserId路径在save前经shouldCreate谓词，
   * type开关false→跳过create（不生成不落库不计角标），返回null。
   * agent域/系统通知（无recipientUserId）不经偏好判断（ADR§1收件域约束）。
   */
  private async persistAndPublish(
    notification: DeepPartial<Notification>,
  ): Promise<Notification | null> {
    // 第一道守卫：v1.0.14 P1-recipient域断言（domain-normalization §2a，architect裁定a降级防御）
    // recipientUserId必须∈users.id域(=JWT sub域)；跨域(agent UUID等)→drop+log，不落库不fan-out。
    // 分层纪律：本断言=数据正确性防线(护全部写入点)；ADR-017 shouldCreate=用户偏好过滤，职责分离不叠加。
    // 有序纪律（预案fa12286）：域断言先行，跨域recipient不消耗偏好缓存读。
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
    // 第二道守卫：v1.0.15偏好过滤（shouldCreate谓词，save前置）
    const recipientUserId = notification.recipientUserId ?? null;
    const type = notification.type;
    if (recipientUserId && type) {
      const allowed = await this.shouldCreate(recipientUserId, type);
      if (!allowed) {
        return null; // 偏好关闭：不生成不落库不计角标（ADR-017§1）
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
  ): Promise<{
    items: Notification[];
    total: number;
    page: number;
    pageSize: number;
  }> {
    // v1.0.21 C1: 默认pageSize 10→20（统一契约）
    // v1.0.23 F1 AC7注记（预研aa4cf107裁定）: user-plane生效默认=DTO预填20；此处解构默认20为
    // agent-plane等无预填调用方的安全网——双源同值遮蔽无害（≠D-PG-2的10≠20型），PM裁定维持现状不强单源化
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

    // v1.0.23 F1回显（NPF-PG-1对位, tasks面task.service.ts:155同款模式）: page/pageSize=skip/take实际执行值
    return {
      items: items.map((n) => this.projectSender(n)),
      total,
      page,
      pageSize,
    };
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

  async createCommentAddedNotification(
    comment: any,
  ): Promise<Notification | null> {
    if (!comment.task?.creatorId) {
      return null;
    }

    const notification = this.notificationRepository.create({
      recipientUserId: comment.task.creatorId,
      senderUserId: comment.authorId,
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
    const notification = this.notificationRepository.create({
      recipientUserId: mentionedUserId,
      senderUserId: comment.authorId,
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

    const notification = this.notificationRepository.create({
      recipientUserId: parentComment.authorId,
      senderUserId: comment.authorId,
      type: NotificationType.COMMENT_REPLY,
      title: "Your comment received a reply",
      content: `Your comment on task "${comment.task?.title || "Unknown task"}" received a reply.`,
      relatedTaskId: comment.taskId,
      relatedCommentId: comment.id,
    });

    return await this.persistAndPublish(notification);
  }

  // ===== v1.0.13 偏好存侧（T1-2；管道不接=v1.0.14激活，终裁2026-12-06）=====

  /**
   * GET /notifications/preferences — 无行时返回默认（typePrefs全true+dnd.disabled），零seed
   */
  async getPreferences(userId: string): Promise<NotificationPreferencesDto> {
    const row = await this.preferencesRepository.findOne({ where: { userId } });
    if (!row) {
      return DEFAULT_NOTIFICATION_PREFERENCES;
    }
    return { typePrefs: row.typePrefs, dnd: row.dnd };
  }

  /**
   * PUT /notifications/preferences — 全量覆盖upsert（一用户一行）
   * 校验细化（回执5条）：HH:mm由DTO正则；start==end此处→400（AC-P4）；
   * 9键白名单/必填由全局ValidationPipe(forbidNonWhitelisted+required)兜底。
   */
  async updatePreferences(
    userId: string,
    prefs: NotificationPreferencesDto,
  ): Promise<NotificationPreferencesDto> {
    if (prefs.dnd.start === prefs.dnd.end) {
      throw new BadRequestException("dnd.start must differ from dnd.end");
    }
    const existing = await this.preferencesRepository.findOne({
      where: { userId },
    });
    const row =
      existing ??
      this.preferencesRepository.create({
        userId,
      } as DeepPartial<UserNotificationPreferences>);
    row.typePrefs = { ...prefs.typePrefs };
    row.dnd = { ...prefs.dnd };
    const saved = await this.preferencesRepository.save(row);
    // v1.0.15管道批（ADR-017§3）: PUT直写缓存（读己之写）；Redis异常静默忽略，不阻断PUT
    try {
      if (this.redis) {
        await this.redis.setex(
          `${NotificationService.PREFS_CACHE_PREFIX}${userId}`,
          NotificationService.PREFS_CACHE_TTL_SECONDS,
          this.serializePrefsForCache(saved.typePrefs),
        );
      }
    } catch {
      // 写缓存失败不影响PUT结果（下次读miss回源DB，最终一致）
    }
    return { typePrefs: saved.typePrefs, dnd: saved.dnd };
  }
}
