import { Injectable, NotFoundException, ForbiddenException, BadRequestException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, IsNull } from 'typeorm';
import { Comment } from './entities/comment.entity';
import { CommentMention } from './entities/comment-mention.entity';
import { canAccessTask, TaskAccessSubject } from '../task/services/task-access';
import { Task } from '../task/entities/task.entity';
import { CommentHistory } from './entities/comment-history.entity';
import { CreateCommentDto, UpdateCommentDto } from './dto/comment.dto';
import { NotificationService } from '../notification/notification.service';
import { User } from '../user/entities/user.entity';
import { toUserSummary } from '../user/dto/user-summary.dto';

/** BUG-V108-03: 评论面 User 关系全量投影为六字段（author/mentionedUser/replies.author/histories.editor） */
function stripCommentUsers(c: Comment): Comment {
  if (c.author) c.author = toUserSummary(c.author) as any;
  if (c.mentions) {
    for (const m of c.mentions) if (m.mentionedUser) m.mentionedUser = toUserSummary(m.mentionedUser) as any;
  }
  if (c.replies) {
    for (const r of c.replies) if (r.author) r.author = toUserSummary(r.author) as any;
  }
  if (c.histories) {
    for (const h of c.histories) if (h.editor) h.editor = toUserSummary(h.editor) as any;
  }
  return c;
}

@Injectable()
export class CommentService {
  private readonly logger = new Logger(CommentService.name);

  /** §6 PRD埋点: 结构化单行JSON事件, ops侧聚合; 零schema变更 (v1.0.9+) */
  private telemetry(event: string, payload: Record<string, unknown>): void {
    this.logger.log(JSON.stringify({ event, ts: new Date().toISOString(), ...payload }));
  }

  constructor(
    @InjectRepository(Comment)
    private commentRepository: Repository<Comment>,
    @InjectRepository(CommentMention)
    private mentionRepository: Repository<CommentMention>,
    @InjectRepository(CommentHistory)
    private historyRepository: Repository<CommentHistory>,
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private dataSource: DataSource,
    private notificationService: NotificationService,
  ) {}

  // 创建评论
  async create(subject: TaskAccessSubject, createCommentDto: CreateCommentDto): Promise<Comment> {
    const userId = subject.id;
    const { taskId, content, parentId, mentions, notifyUsers } = createCommentDto;

    // TD-003/T1: 评论写面同谓 — 无任务访问权者不得在任何任务下落评论
    const targetTask = await this.dataSource.manager.findOne(Task, { where: { id: taskId } });
    if (!targetTask) {
      throw new NotFoundException('任务不存在');
    }
    if (!canAccessTask(subject, targetTask)) {
      throw new ForbiddenException('无权在该任务下评论');
    }

    // v1.0.14 P1-recipient：mentions单一解析点（domain-normalization §2b，architect裁定b主修）
    // FE契约=mentions传username数组；全部条目（含正文@解析）统一经userRepository解析到users.id域
    // （=JWT sub域）；查无→400 UNKNOWN_MENTION（拒绝未识别，不静默丢弃；agent-UUID伪装/不存在用户名两态同此）
    const parsedMentions = this.parseMentions(content);
    const mentionEntries = [...new Set([...(mentions || []), ...parsedMentions])];
    const finalMentions: string[] = [];
    for (const entry of mentionEntries) {
      const user = await this.userRepository.findOne({
        where: { username: entry },
        select: ['id'],
      });
      if (!user) {
        throw new BadRequestException(`UNKNOWN_MENTION: ${entry}`);
      }
      finalMentions.push(user.id);
    }

    // 使用事务创建评论和@提及
    const comment = await this.dataSource.transaction(async (manager) => {
      // 1. 创建评论
      const comment = manager.create(Comment, {
        taskId,
        authorId: userId,
        content,
        parentId: parentId || null,
        isEdited: false,
      });
      await manager.save(comment);

      // 2. 创建@提及
      if (finalMentions && finalMentions.length > 0) {
        const mentionEntities = finalMentions.map((mentionedUserId) =>
          manager.create(CommentMention, {
            commentId: comment.id,
            mentionedUserId,
          }),
        );
        await manager.save(mentionEntities);
      }

      return comment;
    });

    this.telemetry('comment.create', { commentId: comment.id, taskId, userId });

    // 3. 发送通知（在事务外执行，避免影响评论创建）
    try {
      // 获取完整的评论信息（包括关联数据）
      const fullComment = await this.commentRepository.findOne({
        where: { id: comment.id },
        relations: ['task', 'parent', 'parent.author'],
      });

      if (fullComment) {
        // 3.1 发送评论添加通知（通知任务创建者）
        if (fullComment.task && fullComment.task.creatorId !== userId) {
          await this.notificationService.createCommentAddedNotification(fullComment);
        }

        // 3.2 发送@提及通知
        if (finalMentions && finalMentions.length > 0) {
          for (const mentionedUserId of finalMentions) {
            // 不通知自己
            if (mentionedUserId !== userId) {
              await this.notificationService.createCommentMentionNotification(
                fullComment,
                mentionedUserId,
              );
            }
          }
        }

        // 3.3 发送评论回复通知（通知父评论作者）
        if (fullComment.parentId && fullComment.parent) {
          await this.notificationService.createCommentReplyNotification(
            fullComment,
            fullComment.parent,
          );
        }
      }
    } catch (error) {
      // P2-7: 通知失败不影响评论创建，但必须留结构化日志痕迹（禁无声吞没）
      this.logger.error(
        `NOTIFY_FAIL: commentId=${comment.id} taskId=${taskId} — ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }

    return comment;
  }

  // 查询评论列表
  async findByTaskId(taskId: string, page: number = 1, pageSize: number = 20) {
    const skip = (page - 1) * pageSize;

    const [comments, total] = await this.commentRepository.findAndCount({
      where: { taskId, parentId: IsNull() }, // 只查询顶级评论
      relations: ['author', 'mentions', 'mentions.mentionedUser', 'replies', 'replies.author'],
      order: { createdAt: 'DESC' },
      skip,
      take: pageSize,
    });

    // BUG-V108-03: author/mentionedUser/replies.author 六字段安全投影
    for (const c of comments) {
      stripCommentUsers(c);
    }

    return {
      total,
      page,
      pageSize,
      comments,
    };
  }

  // 查询单个评论
  async findOne(id: string): Promise<Comment> {
    const comment = await this.commentRepository.findOne({
      where: { id },
      relations: ['author', 'mentions', 'mentions.mentionedUser', 'histories', 'histories.editor'],
    });

    if (!comment) {
      throw new NotFoundException('评论不存在');
    }

    // BUG-V108-03: author/mentionedUser/histories.editor 六字段安全投影
    return stripCommentUsers(comment);
  }

  // 更新评论
  async update(userId: string, commentId: string, updateCommentDto: UpdateCommentDto): Promise<Comment> {
    const comment = await this.commentRepository.findOne({
      where: { id: commentId },
    });

    if (!comment) {
      throw new NotFoundException('评论不存在');
    }

    if (comment.authorId !== userId) {
      throw new ForbiddenException('无权编辑此评论');
    }

    // 使用事务更新评论和记录历史
    return await this.dataSource.transaction(async (manager) => {
      // 1. 记录编辑历史
      const history = manager.create(CommentHistory, {
        commentId: comment.id,
        content: comment.content,
        editedBy: userId,
      });
      await manager.save(history);

      // 2. 更新评论
      comment.content = updateCommentDto.content;
      comment.isEdited = true;
      await manager.save(comment);

      return comment;
    });
  }

  // 删除评论（软删除）
  async remove(userId: string, commentId: string): Promise<void> {
    const comment = await this.commentRepository.findOne({
      where: { id: commentId },
    });

    if (!comment) {
      throw new NotFoundException('评论不存在');
    }

    if (comment.authorId !== userId) {
      throw new ForbiddenException('无权删除此评论');
    }

    await this.commentRepository.softDelete(commentId);

    this.telemetry('comment.delete', {
      commentId,
      taskId: comment.taskId,
      userId,
    });
  }

  // 解析评论中的@提及（D4/B3 边界修复·architect裁定2026-12-28·v1.4预建池B3）
  // ① 前置边界守卫：@ 前邻字符属用户名字符集时不触发（负向后行断言，杜绝邮箱 a@b.c 误捕）。
  //    守卫集为 [a-zA-Z0-9_-]（用户名字符集去掉 '.'）：'.' 是尾随截尾产生的分隔残渣
  //    （如 '@alice.@bob' 的 '.'），不得阻塞下一 @ 触发。
  // ② 尾随截尾：捕获 token 末尾的 [._-]+ 截去（杜绝 'hi @alice.' 尾点吞入 token）；
  //    截尾后即为待解析 username，仍走上游 userRepository 单一解析通道；截尾后空 token 不产生条目。
  parseMentions(content: string): string[] {
    const mentionRegex = /(?<![a-zA-Z0-9_-])@([a-zA-Z0-9_.-]+)/g;
    const mentions: string[] = [];
    let match;

    while ((match = mentionRegex.exec(content)) !== null) {
      const username = match[1].replace(/[._-]+$/, '');
      if (!username) continue; // 空token不产生条目
      mentions.push(username);
    }

    return mentions;
  }
}
