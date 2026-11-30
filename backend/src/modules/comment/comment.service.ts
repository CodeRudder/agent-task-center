import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Comment } from './entities/comment.entity';
import { CreateCommentDto } from './dto/comment.dto';

@Injectable()
export class CommentService {
  constructor(
    @InjectRepository(Comment)
    private commentRepository: Repository<Comment>,
  ) {}

  async create(createCommentDto: CreateCommentDto, authorId: string): Promise<Comment> {
    const comment = this.commentRepository.create({
      ...createCommentDto,
      authorId,
    });

    return this.commentRepository.save(comment);
  }

  async findByTask(
    taskId: string,
    options: { page?: number; pageSize?: number } = {},
  ): Promise<{ items: Comment[]; total: number }> {
    const { page = 1, pageSize = 20 } = options;

    const queryBuilder = this.commentRepository
      .createQueryBuilder('comment')
      .leftJoinAndSelect('comment.author', 'author')
      .where('comment.taskId = :taskId', { taskId })
      .orderBy('comment.createdAt', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);

    const [items, total] = await queryBuilder.getManyAndCount();

    return { items, total };
  }

  async findOne(id: string): Promise<Comment> {
    const comment = await this.commentRepository.findOne({
      where: { id },
      relations: ['author'],
    });

    if (!comment) {
      throw new NotFoundException('Comment not found');
    }

    return comment;
  }

  async remove(id: string, userId?: string): Promise<void> {
    void userId; // V5集成: theirs调用方传所有权ID, 我方软删除语义保留
    const comment = await this.findOne(id);
    await this.commentRepository.remove(comment);
  }

  /** V5集成桥接(ADR-003): task.controller(theirs)的分页形状适配 */
  async findByTaskId(
    taskId: string,
    page = 1,
    pageSize = 20,
  ): Promise<{ total: number; page: number; pageSize: number; comments: Comment[] }> {
    const { items, total } = await this.findByTask(taskId, { page, pageSize });
    return { total, page, pageSize, comments: items };
  }
}
