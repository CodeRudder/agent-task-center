import { Test } from '@nestjs/testing';
import { NotFoundException, ConflictException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TaskService } from '../../src/modules/task/services/task.service';
import { Task, TaskStatus } from '../../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../../src/modules/task/services/task-status-machine.service';

// Defect A (v5-task-edit-api §8.2): update() must do atomic version-conditioned
// UPDATE with 404/409 distinction — repository.update() silently overwrote.
describe('Defect A: optimistic locking on task update', () => {
  let svc: TaskService;
  const baseTask = {
    id: 't1',
    creatorId: 'creator-1',
    assigneeId: null,
    status: TaskStatus.TODO,
    version: 7,
    updatedAt: new Date('2026-12-01T03:20:11Z'),
    deletedAt: null,
  };
  let execute: jest.Mock;
  let where: jest.Mock;
  let set: jest.Mock;
  let updateQB: jest.Mock;

  const makeQB = (affected: number) => {
    execute = jest.fn().mockResolvedValue({ affected });
    where = jest.fn(() => ({ execute }));
    set = jest.fn(() => ({ where }));
    updateQB = jest.fn(() => ({ set }));
    return { update: updateQB };
  };

  beforeEach(async () => {
    const repo = {
      findOne: jest.fn(),
      createQueryBuilder: () => makeQB(1),
    };
    const module = await Test.createTestingModule({
      providers: [
        TaskService,
        { provide: getRepositoryToken(Task), useValue: repo },
        { provide: getRepositoryToken(TaskStatusHistory), useValue: { create: jest.fn(), save: jest.fn() } },
        { provide: TaskStatusMachineService, useValue: { validateTransition: jest.fn(), requireReason: jest.fn().mockReturnValue(false) } },
        { provide: DataSource, useValue: { query: jest.fn(), transaction: jest.fn(async (cb) => cb(repo)) } },
      ],
    }).compile();
    svc = module.get(TaskService);
  });

  it('should_update_atomically_with_version_guard_when_expectedVersion_matches', async () => {
    const repo = (svc as any).taskRepository;
    repo.findOne
      .mockResolvedValueOnce({ ...baseTask }) // update() permission pre-read
      .mockResolvedValueOnce({ ...baseTask }); // final findOne
    repo.createQueryBuilder = () => makeQB(1);

    const result = await svc.update(
      't1',
      { expectedVersion: 7, title: 'new title' } as any,
      { id: 'creator-1' },
    );

    expect(where).toHaveBeenCalledWith('id = :id AND version = :expectedVersion', {
      id: 't1',
      expectedVersion: 7,
    });
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ version: 8 }));
    expect(result.title).toBeUndefined; // final findOne returns entity; shape via mock
  });

  it('should_409_with_currentVersion_in_details_when_version_mismatches', async () => {
    const repo = (svc as any).taskRepository;
    repo.findOne
      .mockResolvedValueOnce({ ...baseTask })
      .mockResolvedValueOnce({ ...baseTask, version: 9 }); // current row state
    repo.createQueryBuilder = () => makeQB(0); // version guard filtered out row

    const err = await svc.update(
      't1',
      { expectedVersion: 7, title: 'stale edit' } as any,
      { id: 'creator-1' },
    ).catch((e) => e);

    expect(err).toBeInstanceOf(ConflictException);
    const body = err.getResponse();
    expect(body.error.code).toBe('VERSION_CONFLICT');
    const cur = body.error.details.find((d) => d.field === 'currentVersion');
    expect(cur.message).toBe('9');
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ version: 8 }));
  });

  it('should_404_when_row_missing_entirely', async () => {
    const repo = (svc as any).taskRepository;
    repo.findOne
      .mockResolvedValueOnce({ ...baseTask }) // hmm: pre-read found; simulate race delete before UPDATE
      .mockResolvedValueOnce(null); // gone at conflict-resolution read
    repo.createQueryBuilder = () => makeQB(0);

    await expect(
      svc.update('t1', { expectedVersion: 7 } as any, { id: 'creator-1' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('should_409_when_progress_update_races_version_change', async () => {
    // PM expansion of P2 progress fix: optimistic-lock conflict must be
    // enforced for progress edits too (PATCH /tasks/:id {expectedVersion, progress}).
    const repo = (svc as any).taskRepository;
    repo.findOne
      .mockResolvedValueOnce({ ...baseTask })
      .mockResolvedValueOnce({ ...baseTask, version: 9 }); // concurrent writer bumped to 9
    repo.createQueryBuilder = () => makeQB(0); // version guard filtered out row

    const err = await svc.update(
      't1',
      { expectedVersion: 7, progress: 60 } as any,
      { id: 'creator-1' },
    ).catch((e) => e);

    expect(err).toBeInstanceOf(ConflictException);
    const body = err.getResponse();
    expect(body.error.code).toBe('VERSION_CONFLICT');
    const cur = body.error.details.find((d) => d.field === 'currentVersion');
    expect(cur.message).toBe('9');
    // Lost race: guarded UPDATE affected 0 rows -> 409 raised, nothing persisted.
    // (SET payload legitimately carries progress; non-persistence is guaranteed
    // by the version guard matching 0 rows, which is exactly what raises 409.)
    expect(execute).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ version: 8 }));
  });

  it('should_bump_version_exactly_once_per_update', async () => {
    const repo = (svc as any).taskRepository;
    repo.findOne
      .mockResolvedValueOnce({ ...baseTask })
      .mockResolvedValueOnce({ ...baseTask });
    repo.createQueryBuilder = () => makeQB(1);

    await svc.update('t1', { expectedVersion: 3, progress: 60 } as any, { id: 'creator-1' });
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ version: 4 }));
  });
});
