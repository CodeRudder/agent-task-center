import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { join, extname } from 'path';
import { Repository } from 'typeorm';
import { Task } from '../task/entities/task.entity';
import { Attachment } from './entities/attachment.entity';

const MAX_FILE_BYTES = 50 * 1024 * 1024;        // PRD §5.4.2: 50MB/文件
const MAX_TASK_BYTES = 200 * 1024 * 1024;       // 200MB/任务
const MAX_AGENT_BYTES = 5 * 1024 * 1024 * 1024; // 5GB/Agent
const STORAGE_ROOT = process.env.ATTACHMENT_STORAGE_ROOT || join(process.cwd(), 'data', 'attachments');

// PRD三重校验之魔数表 (扩展名+MIME+文件头)
const MAGIC: Array<{ ext: string; mime: string; bytes: number[]; offset?: number }> = [
  { ext: '.png', mime: 'image/png', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { ext: '.jpg', mime: 'image/jpeg', bytes: [0xff, 0xd8, 0xff] },
  { ext: '.pdf', mime: 'application/pdf', bytes: [0x25, 0x50, 0x44, 0x46] },
  { ext: '.zip', mime: 'application/zip', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { ext: '.json', mime: 'application/json', bytes: [0x7b] },
  { ext: '.csv', mime: 'text/csv', bytes: [] }, // 文本类无魔数, 双重校验
  { ext: '.txt', mime: 'text/plain', bytes: [] },
  { ext: '.md', mime: 'text/markdown', bytes: [] },
];

const STORAGE_DIR_RE = /^[\w./-]+$/;

@Injectable()
export class AttachmentsService {
  constructor(
    @InjectRepository(Attachment)
    private readonly repo: Repository<Attachment>,
    @InjectRepository(Task)
    private readonly taskRepo: Repository<Task>,
  ) {}

  private async assertOwnership(taskId: string, agentId: string): Promise<Task> {
    const task = await this.taskRepo.findOne({ where: { id: taskId } });
    if (!task) throw new NotFoundException('任务不存在');
    if (task.assigneeId !== agentId) throw new ForbiddenException('只能操作分配给自己的任务');
    return task;
  }

  private validateMagic(buffer: Buffer, ext: string, mime: string): void {
    const spec = MAGIC.find((m) => m.ext === ext.toLowerCase());
    if (!spec) throw new BadRequestException(`不支持的文件类型: ${ext}`);
    if (spec.bytes.length > 0) {
      const head = buffer.subarray(0, spec.bytes.length);
      if (!spec.bytes.every((b, i) => head[i] === b)) {
        throw new BadRequestException('文件头与扩展名不符 (魔数校验失败)');
      }
    }
    if (!mime.startsWith(spec.mime.split('/')[0])) {
      throw new BadRequestException(`MIME类型 ${mime} 与扩展名 ${ext} 不符`);
    }
  }

  async upload(taskId: string, agentId: string, filename: string, mime: string, buffer: Buffer): Promise<Attachment> {
    await this.assertOwnership(taskId, agentId);
    if (buffer.length > MAX_FILE_BYTES) throw new BadRequestException('单文件超50MB (PRD §5.4.2)');
    this.validateMagic(buffer, extname(filename) || '.bin', mime);

    const taskTotal = await this.repo
      .createQueryBuilder('a')
      .select('COALESCE(SUM(a.sizeBytes),0)', 'sum')
      .where('a.taskId = :id', { id: taskId })
      .getRawOne();
    if (Number(taskTotal.sum) + buffer.length > MAX_TASK_BYTES) {
      throw new BadRequestException('任务附件累计超200MB (PRD §5.4.2)');
    }
    const agentTotal = await this.repo
      .createQueryBuilder('a')
      .select('COALESCE(SUM(a.sizeBytes),0)', 'sum')
      .where('a.uploaderAgentId = :id', { id: agentId })
      .getRawOne();
    if (Number(agentTotal.sum) + buffer.length > MAX_AGENT_BYTES) {
      throw new BadRequestException('Agent附件累计超5GB (PRD §5.4.2)');
    }

    const checksum = createHash('sha256').update(buffer).digest('hex');
    const safeName = `${Date.now()}-${checksum.slice(0, 12)}${extname(filename)}`;
    const dir = join(STORAGE_ROOT, taskId);
    if (!STORAGE_DIR_RE.test(dir.replace(STORAGE_ROOT, ''))) throw new BadRequestException('非法路径');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, safeName), buffer);

    return this.repo.save(
      this.repo.create({
        taskId,
        uploaderAgentId: agentId,
        filename,
        mimeType: mime,
        sizeBytes: buffer.length,
        storagePath: join(taskId, safeName),
        checksumSha256: checksum,
      }),
    );
  }

  async list(taskId: string, agentId: string): Promise<Attachment[]> {
    await this.assertOwnership(taskId, agentId);
    return this.repo.find({ where: { taskId }, order: { createdAt: 'DESC' } });
  }

  async download(taskId: string, attachmentId: string, agentId: string): Promise<{ filename: string; mime: string; checksumSha256: string; buffer: Buffer }> {
    await this.assertOwnership(taskId, agentId);
    const att = await this.repo.findOne({ where: { id: attachmentId, taskId } });
    if (!att) throw new NotFoundException('附件不存在');
    const full = join(STORAGE_ROOT, att.storagePath);
    if (!STORAGE_DIR_RE.test(att.storagePath) || !existsSync(full)) throw new NotFoundException('文件已丢失');
    return { filename: att.filename, mime: att.mimeType, checksumSha256: att.checksumSha256, buffer: readFileSync(full) };
  }

  async remove(taskId: string, attachmentId: string, agentId: string): Promise<void> {
    await this.assertOwnership(taskId, agentId);
    const att = await this.repo.findOne({ where: { id: attachmentId, taskId } });
    if (!att) throw new NotFoundException('附件不存在');
    await this.repo.remove(att);
    // 存储清理尽力而为: DB删除为准, 文件丢失不阻断 (TC-003, Sprint 2)
    try {
      unlinkSync(join(STORAGE_ROOT, att.storagePath));
    } catch {
      // 文件不存在或清理失败均容忍
    }
  }

  async agentUsage(agentId: string): Promise<number> {
    const r = await this.repo
      .createQueryBuilder('a')
      .select('COALESCE(SUM(a.sizeBytes),0)', 'sum')
      .where('a.uploaderAgentId = :id', { id: agentId })
      .getRawOne();
    return Number(r.sum);
  }
}
