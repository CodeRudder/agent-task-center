import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { existsSync, readdirSync, rmSync, statSync } from 'fs';
import { join } from 'path';
import { Repository } from 'typeorm';
import { Attachment } from './entities/attachment.entity';
import { STORAGE_ROOT } from './attachments.constants';

/** sweeper专用uuid字面校验(QA P2: 共享STORAGE_DIR_RE含./-过宽, 非uuid名直入IN查询会打崩cast) */
const TASK_ID_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * TD-004 附件孤儿清扫 (设计: docs/design/TD-004-orphan-sweep-design.md)
 *
 * 孤儿谓词(Architect终裁定稿): 目录taskId的attachments行计数===0
 * (不滤tasks.deleted_at, 不查tasks侧 — O1/O4行亡文件存=孤儿, O2软删行存=保留,
 *  O3硬删FK级联行亡=孤儿, 三态全覆盖)
 *
 * 安全阀: ①目录mtime年龄≥ORPHAN_MIN_AGE_MINUTES(默认60, 防 in-flight upload 竞态)
 *         ②ORPHAN_SWEEP_DRYRUN(默认true, 首版只观测)
 *         ③单轮目录上限ORPHAN_MAX_DIRS_PER_RUN(默认500, 防STORAGE_ROOT误配雪崩)
 */
export interface OrphanReport {
  scannedDirs: number;
  orphanDirs: string[];
  orphanFiles: number;
  orphanBytes: number;
  /** 非uuid外来目录: skip+WARN入清单, 管理员人工处置(Architect裁定: sweeper删除权=uuid+无行+aged三重命中) */
  skippedDirs: string[];
}

export interface SweepResult extends OrphanReport {
  dryRun: boolean;
  removedDirs: string[];
  failedDirs: string[];
  capped: boolean;
}

// 阀值在调用时读取(env可测中调整); cron开关在装饰期读取(静态)
const minAgeMs = () => Number(process.env.ORPHAN_MIN_AGE_MINUTES || 60) * 60_000;
const maxDirs = () => Number(process.env.ORPHAN_MAX_DIRS_PER_RUN || 500);
const dryRunDefault = () => (process.env.ORPHAN_SWEEP_DRYRUN ?? 'true') !== 'false';
const cronEnabled = () => process.env.ORPHAN_CRON_ENABLED === 'true';

@Injectable()
export class OrphanSweepService {
  private readonly logger = new Logger(OrphanSweepService.name);

  constructor(
    @InjectRepository(Attachment)
    private readonly repo: Repository<Attachment>,
  ) {}

  /** 磁盘目录清单: uuid形目录 + 外来目录(O5兜底: 无行可查, 直接判孤儿, 不入IN查询) */
  private listStorageDirs(): { uuidDirs: string[]; foreignDirs: string[] } {
    if (!existsSync(STORAGE_ROOT)) return { uuidDirs: [], foreignDirs: [] };
    const out = { uuidDirs: [] as string[], foreignDirs: [] as string[] };
    for (const d of readdirSync(STORAGE_ROOT)) {
      const full = join(STORAGE_ROOT, d);
      try {
        if (!statSync(full).isDirectory()) continue;
      } catch {
        continue;
      }
      (TASK_ID_UUID_RE.test(d) ? out.uuidDirs : out.foreignDirs).push(d);
    }
    return out;
  }

  /** 孤儿判定: 附件行计数===0 (终裁谓词, 无tasks侧过滤) */
  private async orphanIds(dirs: string[]): Promise<Set<string>> {
    if (dirs.length === 0) return new Set();
    const orphans = new Set<string>();
    for (let i = 0; i < dirs.length; i += 200) {
      const chunk = dirs.slice(i, i + 200);
      const rows: Array<{ task_id: string; cnt: string }> = await this.repo
        .createQueryBuilder('a')
        .select('a.task_id', 'task_id')
        .addSelect('COUNT(*)', 'cnt')
        .where('a.task_id IN (:...ids)', { ids: chunk })
        .groupBy('a.task_id')
        .getRawMany();
      const live = new Set(rows.map((r) => r.task_id));
      for (const d of chunk) if (!live.has(d)) orphans.add(d);
    }
    return orphans;
  }

  private dirStats(orphanDirs: string[]): { files: number; bytes: number } {
    let files = 0;
    let bytes = 0;
    for (const d of orphanDirs) {
      const full = join(STORAGE_ROOT, d);
      if (!existsSync(full)) continue;
      for (const f of readdirSync(full)) {
        try {
          const st = statSync(join(full, f));
          if (st.isFile()) {
            files += 1;
            bytes += st.size;
          }
        } catch {
          /* 竞态容忍 */
        }
      }
    }
    return { files, bytes };
  }

  async scan(): Promise<OrphanReport> {
    const { uuidDirs, foreignDirs } = this.listStorageDirs();
    if (foreignDirs.length > 0) {
      this.logger.warn(`foreign (non-uuid) dirs skipped (need manual triage): ${foreignDirs.join(',')}`);
    }
    const orphans = await this.orphanIds(uuidDirs);
    const orphanDirs = uuidDirs.filter((d) => orphans.has(d));
    const { files, bytes } = this.dirStats(orphanDirs);
    return {
      scannedDirs: uuidDirs.length + foreignDirs.length,
      orphanDirs,
      orphanFiles: files,
      orphanBytes: bytes,
      skippedDirs: foreignDirs,
    };
  }

  async sweep(forceDryRun?: boolean): Promise<SweepResult> {
    const report = await this.scan();
    const dryRun = forceDryRun ?? dryRunDefault();
    const now = Date.now();
    const minAge = minAgeMs();
    const cap = maxDirs();
    const removedDirs: string[] = [];
    const failedDirs: string[] = [];
    let capped = false;

    const candidates = report.orphanDirs.filter((d) => {
      const full = join(STORAGE_ROOT, d);
      try {
        return now - statSync(full).mtimeMs >= minAge;
      } catch {
        return false;
      }
    });

    // QA补强用例6: 候选超限=整轮中止零删除 — 防STORAGE_ROOT误配时先删500再熔断
    if (candidates.length > cap) {
      this.logger.warn(
        `orphan sweep ABORTED: candidates=${candidates.length} > cap=${cap} — 疑似STORAGE_ROOT误配, 零删除, 请人工核对`,
      );
      return { ...report, dryRun: true, removedDirs: [], failedDirs: [], capped: true };
    }

    for (const d of candidates) {
      const full = join(STORAGE_ROOT, d);
      if (dryRun) {
        removedDirs.push(d);
        continue;
      }
      try {
        rmSync(full, { recursive: true, force: true });
        removedDirs.push(d);
      } catch (e) {
        failedDirs.push(d);
        this.logger.warn(`orphan dir remove failed: ${d} (${(e as Error).message})`);
      }
    }

    this.logger.log(
      `sweep done: scanned=${report.scannedDirs} orphans=${report.orphanDirs.length} removed=${removedDirs.length} dryRun=${dryRun} capped=${capped}`,
    );
    return { ...report, dryRun, removedDirs, failedDirs, capped };
  }

  /** PROD/TEST低峰清扫; dev默认不注册(ORPHAN_CRON_ENABLED显式开启才挂) */
  @Cron('0 3 * * *', { disabled: !cronEnabled(), name: 'orphan-sweep' })
  async cronSweep(): Promise<void> {
    await this.sweep();
  }
}
