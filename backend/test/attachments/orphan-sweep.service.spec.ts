import { OrphanSweepService } from '../../src/modules/attachments/orphan-sweep.service';
import { Repository } from 'typeorm';
import { existsSync, mkdirSync, rmSync, writeFileSync, utimesSync } from 'fs';
import { join } from 'path';

describe('OrphanSweepService (TD-004, D1)', () => {
  const ROOT = join(process.cwd(), 'data', 'attachments');
  const LIVE = '11111111-1111-4111-8111-111111111111';      // 有活跃附件行
  const SOFT = '22222222-2222-4222-8222-222222222222';      // 软删任务的附件(行存,task.deleted_at置位)
  const ORPH = '33333333-3333-4333-8333-333333333333';      // 无任何行 = 孤儿

  let svc: OrphanSweepService;
  let countRows: Array<{ task_id: string; cnt: string }>;

  const qbFactory = {
    select: () => qbFactory,
    addSelect: () => qbFactory,
    where: () => qbFactory,
    groupBy: () => qbFactory,
    getRawMany: async () => countRows,
  };
  const repo = { createQueryBuilder: jest.fn(() => qbFactory) } as unknown as Repository<any>;

  const seed = (id: string, file = 'x.png') => {
    const dir = join(ROOT, id);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, file), Buffer.alloc(8, 1));
    return dir;
  };

  beforeAll(() => {
    process.env.ORPHAN_MIN_AGE_MINUTES = '60';
    process.env.ORPHAN_MAX_DIRS_PER_RUN = '500';
    process.env.ORPHAN_SWEEP_DRYRUN = 'false';
  });

  beforeEach(() => {
    jest.clearAllMocks();
    [LIVE, SOFT, ORPH].forEach((id) => seed(id));
    // 孤儿目录回拨mtime越过60min年龄阀(仅LIVE/SOFT的保留语义不受影响)
    const stale = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(join(ROOT, ORPH), stale, stale);
    countRows = [
      { task_id: LIVE, cnt: '1' },
      { task_id: SOFT, cnt: '2' }, // 行存在 — 谓词不查tasks.deleted_at, 软删=保留
    ];
    svc = new OrphanSweepService(repo);
  });

  afterAll(() => {
    rmSync(ROOT, { recursive: true, force: true });
    delete process.env.ORPHAN_MIN_AGE_MINUTES;
    delete process.env.ORPHAN_MAX_DIRS_PER_RUN;
    delete process.env.ORPHAN_SWEEP_DRYRUN;
  });

  it('should_flag_dir_without_live_rows_as_orphan_and_remove', async () => {
    const r = await svc.sweep();
    expect(r.orphanDirs).toContain(ORPH);
    expect(r.removedDirs).toContain(ORPH);
    expect(existsSync(join(ROOT, ORPH))).toBe(false);
    expect(existsSync(join(ROOT, LIVE))).toBe(true);
  });

  it('should_keep_dir_of_soft_deleted_task', async () => {
    // 关键反向用例: 软删任务附件行存在(不滤deleted_at) → 目录必须保留
    const r = await svc.sweep();
    expect(r.orphanDirs).not.toContain(SOFT);
    expect(existsSync(join(ROOT, SOFT))).toBe(true);
  });

  it('should_respect_min_age_fresh_dirs_skipped', async () => {
    // 新鲜目录(mtime=now)即使行亡也不清扫 — 防 in-flight upload 竞态
    const dir = seed(ORPH);
    const now = new Date();
    utimesSync(dir, now, now);
    const r = await svc.sweep();
    expect(r.removedDirs).not.toContain(ORPH);
    expect(existsSync(dir)).toBe(true);
  });

  it('should_respect_dryrun_no_deletion', async () => {
    const r = await svc.sweep(true);
    expect(r.dryRun).toBe(true);
    expect(r.removedDirs).toContain(ORPH);
    expect(existsSync(join(ROOT, ORPH))).toBe(true); // 只报不删
  });

  it('should_skip_non_uuid_foreign_dir_without_500_and_preserve_it', async () => {
    // QA P2回归 + Architect终裁: 非uuid=不可分类外来物 → skip+WARN+skippedDirs清单,
    // 不自动判孤儿不删除 (删除权=uuid+无行+aged三重命中; 外来物可能是别人的数据)
    const foreign = seed('not-a-uuid');
    utimesSync(foreign, new Date(Date.now() - 2 * 60 * 60 * 1000), new Date(Date.now() - 2 * 60 * 60 * 1000));
    const r = await svc.sweep();
    expect(r.skippedDirs).toContain('not-a-uuid');
    expect(r.orphanDirs).not.toContain('not-a-uuid');
    expect(r.removedDirs).not.toContain('not-a-uuid');
    expect(existsSync(foreign)).toBe(true); // 人工处置, sweeper不碰
    process.env.ORPHAN_MAX_DIRS_PER_RUN = '500';
  });

  it('should_abort_with_zero_deletion_when_candidates_exceed_cap', async () => {
    // QA用例6: 候选超限=整轮中止零删除+告警(防误配先删500再熔断的雪崩)
    process.env.ORPHAN_MAX_DIRS_PER_RUN = '2';
    const svc2 = new OrphanSweepService(repo);
    const o2 = '44444444-4444-4444-8444-444444444444';
    const o3 = '55555555-5555-4555-8555-555555555555';
    seed(o2);
    seed(o3);
    const stale2 = new Date(Date.now() - 2 * 60 * 60 * 1000);
    [ORPH, o2, o3].forEach((d) => utimesSync(join(ROOT, d), stale2, stale2));
    countRows = []; // 全部行亡 → 候选3 > cap2
    const r = await svc2.sweep();
    expect(r.capped).toBe(true);
    expect(r.removedDirs).toEqual([]); // 零删除
    expect(r.failedDirs).toEqual([]);
    [ORPH, o2, o3].forEach((d) => expect(existsSync(join(ROOT, d))).toBe(true));
    // 恢复
    process.env.ORPHAN_MAX_DIRS_PER_RUN = '500';
  });
});
