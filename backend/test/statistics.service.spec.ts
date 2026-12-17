import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Task } from '../src/modules/task/entities/task.entity';
import { StatisticsService } from '../src/modules/statistics/statistics.service';
import { StatisticsTimeRange } from '../src/modules/statistics/dto/task-statistics.dto';

/**
 * F3-T2 test expansion (PM assignment 2026-12-17, following T1 precedent):
 * statistics.service correctness pins — status/priority aggregation, tag/category folding,
 * date & assignee filter seams, workload per-user rollup, daily trend bucketing,
 * plus empty-input zero-division guards.
 * Pure spec addition (zero src changes). Pin contracts, not implementation details (readback discipline).
 */

type AnyTask = Record<string, any>;

function makeTask(overrides: Partial<AnyTask> = {}): AnyTask {
  return {
    id: 't-' + Math.random().toString(36).slice(2, 8),
    status: 'todo',
    priority: 'medium',
    tags: [],
    categories: [],
    assignee: null,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    ...overrides,
  };
}

function makeRepo(tasks: AnyTask[] = []) {
  const qb = {
    andWhere: jest.fn().mockReturnThis(),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(tasks),
  };
  return {
    createQueryBuilder: jest.fn(() => qb),
    qb,
  };
}

async function buildService(repo: ReturnType<typeof makeRepo>) {
  const module = await Test.createTestingModule({
    providers: [
      StatisticsService,
      { provide: getRepositoryToken(Task), useValue: repo },
    ],
  }).compile();
  return module.get(StatisticsService);
}

const BETWEEN = 'task.createdAt BETWEEN :startDate AND :endDate';

describe('StatisticsService.getTaskStatistics (F3-T2)', () => {
  it('should_return_zeroed_statistics_when_repo_is_empty', async () => {
    const svc = await buildService(makeRepo([]));
    const out = await svc.getTaskStatistics({});
    expect(out.totalTasks).toBe(0);
    expect(out.completedTasks).toBe(0);
    expect(out.completionRate).toBe(0);
    expect(out.statusStatistics).toEqual({ todo: 0, inProgress: 0, review: 0, done: 0, blocked: 0 });
    expect(out.tagStatistics).toEqual([]);
    expect(out.categoryStatistics).toEqual([]);
  });

  it('should_count_all_five_statuses_correctly', async () => {
    const tasks = [
      makeTask({ status: 'todo' }),
      makeTask({ status: 'in_progress' }),
      makeTask({ status: 'review' }),
      makeTask({ status: 'done' }),
      makeTask({ status: 'blocked' }),
      makeTask({ status: 'done' }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getTaskStatistics({});
    expect(out.statusStatistics).toEqual({ todo: 1, inProgress: 1, review: 1, done: 2, blocked: 1 });
  });

  it('should_count_priority_levels_correctly', async () => {
    const tasks = [
      makeTask({ priority: 'high' }),
      makeTask({ priority: 'high' }),
      makeTask({ priority: 'medium' }),
      makeTask({ priority: 'low' }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getTaskStatistics({});
    expect(out.priorityStatistics).toEqual({ high: 2, medium: 1, low: 1 });
  });

  it('should_compute_completion_rate_as_completed_over_total_percent', async () => {
    const tasks = [
      makeTask({ status: 'done' }),
      makeTask({ status: 'done' }),
      makeTask({ status: 'todo' }),
      makeTask({ status: 'blocked' }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getTaskStatistics({});
    expect(out.totalTasks).toBe(4);
    expect(out.completedTasks).toBe(2);
    expect(out.completionRate).toBeCloseTo(50, 6);
  });

  it('should_aggregate_tag_counts_across_tasks', async () => {
    const tasks = [
      makeTask({ tags: [{ name: 'backend' }, { name: 'urgent' }] }),
      makeTask({ tags: [{ name: 'backend' }] }),
      makeTask({ tags: [] }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getTaskStatistics({});
    expect(out.tagStatistics).toEqual(
      expect.arrayContaining([
        { tagName: 'backend', count: 2 },
        { tagName: 'urgent', count: 1 },
      ]),
    );
    expect(out.tagStatistics).toHaveLength(2);
  });

  it('should_aggregate_category_counts_across_tasks', async () => {
    const tasks = [
      makeTask({ categories: [{ name: 'infra' }] }),
      makeTask({ categories: [{ name: 'infra' }, { name: 'ops' }] }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getTaskStatistics({});
    expect(out.categoryStatistics).toEqual(
      expect.arrayContaining([
        { categoryName: 'infra', count: 2 },
        { categoryName: 'ops', count: 1 },
      ]),
    );
  });

  it('should_apply_assignee_filter_when_userId_given', async () => {
    const repo = makeRepo([]);
    const svc = await buildService(repo);
    await svc.getTaskStatistics({ userId: 'u-42' });
    expect(repo.qb.andWhere).toHaveBeenCalledWith('task.assigneeId = :userId', { userId: 'u-42' });
  });

  it('should_apply_between_filter_when_custom_range_has_both_dates', async () => {
    const repo = makeRepo([]);
    const svc = await buildService(repo);
    await svc.getTaskStatistics({
      timeRange: StatisticsTimeRange.CUSTOM,
      startDate: '2026-12-01T00:00:00Z',
      endDate: '2026-12-15T23:59:59Z',
    });
    expect(repo.qb.andWhere).toHaveBeenCalledWith(BETWEEN, {
      startDate: expect.any(Date),
      endDate: expect.any(Date),
    });
  });

  it('should_skip_date_filter_when_custom_range_missing_dates', async () => {
    const repo = makeRepo([]);
    const svc = await buildService(repo);
    await svc.getTaskStatistics({ timeRange: StatisticsTimeRange.CUSTOM, startDate: '2026-12-01T00:00:00Z' });
    const dateCalls = repo.qb.andWhere.mock.calls.filter((c: any[]) => c[0] === BETWEEN);
    expect(dateCalls).toHaveLength(0);
  });

  it('should_derive_week_range_from_timeRange_with_start_before_end', async () => {
    const repo = makeRepo([]);
    const svc = await buildService(repo);
    await svc.getTaskStatistics({ timeRange: StatisticsTimeRange.WEEK });
    expect(repo.qb.andWhere).toHaveBeenCalledTimes(1);
    const [sql, params] = repo.qb.andWhere.mock.calls[0];
    expect(sql).toBe(BETWEEN);
    expect(params.startDate).toBeInstanceOf(Date);
    expect(params.endDate).toBeInstanceOf(Date);
    const diffDays = (params.endDate.getTime() - params.startDate.getTime()) / 86_400_000;
    // Red/green pin: red before fix (endDate shared reference mutated in place, diff===0),
    // green after fix/v1023-f3 (endDate cloned at parseQuery entry, 7-day rolling window).
    expect(diffDays).toBeGreaterThanOrEqual(6.9);
    expect(diffDays).toBeLessThanOrEqual(7.1);
  });

  it('should_derive_today_range_from_midnight_to_now', async () => {
    const repo = makeRepo([]);
    const svc = await buildService(repo);
    await svc.getTaskStatistics({ timeRange: StatisticsTimeRange.TODAY });
    expect(repo.qb.andWhere).toHaveBeenCalledTimes(1);
    const [sql, params] = repo.qb.andWhere.mock.calls[0];
    expect(sql).toBe(BETWEEN);
    expect(params.startDate).toBeInstanceOf(Date);
    expect(params.endDate).toBeInstanceOf(Date);
    const diffDays = (params.endDate.getTime() - params.startDate.getTime()) / 86_400_000;
    // Red/green pin: strict lower bound IS the redness proof — reverting fix/v1023-f3
    // (endDate shared reference mutated to midnight) yields diff===0 → red here.
    // Upper bound <1d locks the midnight..now window.
    // Theoretical flake window: local midnight 00:00:00.000 instant only (~1e-8/run);
    // host TZ Asia/Shanghai has no DST, zero practical risk.
    // Midnight h/m/s/ms zero assertions below are a semantic lock, NOT a redness basis.
    expect(diffDays).toBeGreaterThan(0);
    expect(diffDays).toBeLessThan(1);
    expect(params.startDate.getHours()).toBe(0);
    expect(params.startDate.getMinutes()).toBe(0);
    expect(params.startDate.getSeconds()).toBe(0);
    expect(params.startDate.getMilliseconds()).toBe(0);
  });

  it('should_derive_month_range_as_rolling_one_month_window', async () => {
    const repo = makeRepo([]);
    const svc = await buildService(repo);
    await svc.getTaskStatistics({ timeRange: StatisticsTimeRange.MONTH });
    expect(repo.qb.andWhere).toHaveBeenCalledTimes(1);
    const [sql, params] = repo.qb.andWhere.mock.calls[0];
    expect(sql).toBe(BETWEEN);
    expect(params.startDate).toBeInstanceOf(Date);
    expect(params.endDate).toBeInstanceOf(Date);
    const diffDays = (params.endDate.getTime() - params.startDate.getTime()) / 86_400_000;
    // Red/green pin: red before fix (diff===0), green after fix/v1023-f3 (1-month rolling
    // window; setMonth clamping keeps real domain [28,31], band absorbs DST via ±0.1d).
    expect(diffDays).toBeGreaterThanOrEqual(27.9);
    expect(diffDays).toBeLessThanOrEqual(31.1);
  });

  it('should_derive_quarter_range_as_rolling_three_month_window', async () => {
    const repo = makeRepo([]);
    const svc = await buildService(repo);
    await svc.getTaskStatistics({ timeRange: StatisticsTimeRange.QUARTER });
    expect(repo.qb.andWhere).toHaveBeenCalledTimes(1);
    const [sql, params] = repo.qb.andWhere.mock.calls[0];
    expect(sql).toBe(BETWEEN);
    expect(params.startDate).toBeInstanceOf(Date);
    expect(params.endDate).toBeInstanceOf(Date);
    const diffDays = (params.endDate.getTime() - params.startDate.getTime()) / 86_400_000;
    // Red/green pin: red before fix (diff===0), green after fix/v1023-f3 (3-month rolling
    // window; real domain [89,92] days, band absorbs DST via ±0.1d).
    expect(diffDays).toBeGreaterThanOrEqual(88.9);
    expect(diffDays).toBeLessThanOrEqual(92.1);
  });

  it('should_derive_year_range_as_rolling_one_year_window', async () => {
    const repo = makeRepo([]);
    const svc = await buildService(repo);
    await svc.getTaskStatistics({ timeRange: StatisticsTimeRange.YEAR });
    expect(repo.qb.andWhere).toHaveBeenCalledTimes(1);
    const [sql, params] = repo.qb.andWhere.mock.calls[0];
    expect(sql).toBe(BETWEEN);
    expect(params.startDate).toBeInstanceOf(Date);
    expect(params.endDate).toBeInstanceOf(Date);
    const diffDays = (params.endDate.getTime() - params.startDate.getTime()) / 86_400_000;
    // Red/green pin: red before fix (diff===0), green after fix/v1023-f3 (1-year rolling
    // window; real domain [365,366] days incl. leap clamping (Feb29→Mar1=365),
    // band absorbs DST via ±0.1d).
    expect(diffDays).toBeGreaterThanOrEqual(364.9);
    expect(diffDays).toBeLessThanOrEqual(366.1);
  });
});

describe('StatisticsService.getWorkloadStatistics (F3-T2)', () => {
  it('should_skip_tasks_without_assignee', async () => {
    const tasks = [
      makeTask({ assignee: null }),
      makeTask({ assignee: { id: 'u-1', displayName: 'Alice' }, status: 'done' }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getWorkloadStatistics({});
    expect(out.users).toHaveLength(1);
    expect(out.totalTasks).toBe(2);
  });

  it('should_count_assigned_completed_in_progress_per_user', async () => {
    const alice = { id: 'u-1', displayName: 'Alice' };
    const tasks = [
      makeTask({ assignee: alice, status: 'done' }),
      makeTask({ assignee: alice, status: 'in_progress' }),
      makeTask({ assignee: alice, status: 'todo' }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getWorkloadStatistics({});
    expect(out.users[0]).toMatchObject({
      userId: 'u-1',
      userName: 'Alice',
      assignedTasks: 3,
      completedTasks: 1,
      inProgressTasks: 1,
    });
  });

  it('should_fall_back_userName_to_null_when_displayName_missing', async () => {
    const tasks = [makeTask({ assignee: { id: 'u-9' }, status: 'todo' })];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getWorkloadStatistics({});
    expect(out.users[0].userName).toBeNull();
  });

  it('should_compute_per_user_completion_rate', async () => {
    const alice = { id: 'u-1', displayName: 'Alice' };
    const tasks = [
      makeTask({ assignee: alice, status: 'done' }),
      makeTask({ assignee: alice, status: 'done' }),
      makeTask({ assignee: alice, status: 'todo' }),
      makeTask({ assignee: alice, status: 'blocked' }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getWorkloadStatistics({});
    expect(out.users[0].completionRate).toBeCloseTo(50, 6);
  });

  it('should_average_completion_rate_across_users', async () => {
    const alice = { id: 'u-1', displayName: 'Alice' };
    const bob = { id: 'u-2', displayName: 'Bob' };
    const tasks = [
      makeTask({ assignee: alice, status: 'done' }),
      makeTask({ assignee: alice, status: 'todo' }),
      makeTask({ assignee: bob, status: 'done' }),
      makeTask({ assignee: bob, status: 'done' }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getWorkloadStatistics({});
    expect(out.users.find((u: any) => u.userId === 'u-1').completionRate).toBeCloseTo(50, 6);
    expect(out.users.find((u: any) => u.userId === 'u-2').completionRate).toBeCloseTo(100, 6);
    expect(out.averageCompletionRate).toBeCloseTo(75, 6);
  });

  it('should_return_zero_average_when_no_users_have_workload', async () => {
    const svc = await buildService(makeRepo([makeTask({ assignee: null })]));
    const out = await svc.getWorkloadStatistics({});
    expect(out.users).toHaveLength(0);
    expect(out.averageCompletionRate).toBe(0);
  });
});

describe('StatisticsService.getTrendAnalysis (F3-T2)', () => {
  it('should_bucket_daily_by_createdAt_utc_date', async () => {
    const tasks = [
      makeTask({ createdAt: new Date('2026-12-01T10:00:00Z') }),
      makeTask({ createdAt: new Date('2026-12-01T18:00:00Z') }),
      makeTask({ createdAt: new Date('2026-12-02T09:00:00Z') }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getTrendAnalysis({});
    expect(out.dailyTrends.map((d: any) => d.date)).toEqual(['2026-12-01', '2026-12-02']);
  });

  it('should_count_created_completed_blocked_per_day', async () => {
    const tasks = [
      makeTask({ createdAt: new Date('2026-12-01T10:00:00Z'), status: 'done' }),
      makeTask({ createdAt: new Date('2026-12-01T11:00:00Z'), status: 'blocked' }),
      makeTask({ createdAt: new Date('2026-12-01T12:00:00Z'), status: 'todo' }),
      makeTask({ createdAt: new Date('2026-12-02T09:00:00Z'), status: 'done' }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getTrendAnalysis({});
    expect(out.dailyTrends[0]).toMatchObject({
      date: '2026-12-01',
      createdTasks: 3,
      completedTasks: 1,
      blockedTasks: 1,
    });
    expect(out.dailyTrends[1]).toMatchObject({ date: '2026-12-02', createdTasks: 1, completedTasks: 1 });
  });

  it('should_sort_daily_trends_ascending', async () => {
    const tasks = [
      makeTask({ createdAt: new Date('2026-12-03T10:00:00Z') }),
      makeTask({ createdAt: new Date('2026-12-01T10:00:00Z') }),
      makeTask({ createdAt: new Date('2026-12-02T10:00:00Z') }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getTrendAnalysis({});
    const dates = out.dailyTrends.map((d: any) => d.date);
    expect(dates).toEqual([...dates].sort((a: string, b: string) => a.localeCompare(b)));
    expect(dates[0]).toBe('2026-12-01');
  });

  it('should_use_divisor_one_when_no_trend_days_to_avoid_zero_division', async () => {
    const svc = await buildService(makeRepo([]));
    const out = await svc.getTrendAnalysis({});
    expect(out.dailyTrends).toEqual([]);
    expect(out.totalCreated).toBe(0);
    expect(out.totalCompleted).toBe(0);
    expect(out.averageDailyCreated).toBe(0);
    expect(out.averageDailyCompleted).toBe(0);
  });

  it('should_average_daily_created_completed_over_trend_days', async () => {
    const tasks = [
      makeTask({ createdAt: new Date('2026-12-01T10:00:00Z'), status: 'done' }),
      makeTask({ createdAt: new Date('2026-12-02T10:00:00Z') }),
    ];
    const svc = await buildService(makeRepo(tasks));
    const out = await svc.getTrendAnalysis({});
    expect(out.totalCreated).toBe(2);
    expect(out.totalCompleted).toBe(1);
    expect(out.averageDailyCreated).toBeCloseTo(1, 6);
    expect(out.averageDailyCompleted).toBeCloseTo(0.5, 6);
  });
});
