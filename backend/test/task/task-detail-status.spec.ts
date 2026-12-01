import { Test } from '@nestjs/testing';
import { ConflictException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TaskService } from '../../src/modules/task/services/task.service';
import { Task, TaskStatus } from '../../src/modules/task/entities/task.entity';
import { TaskStatusHistory } from '../../src/modules/task/entities/task-status-history.entity';
import { TaskStatusMachineService } from '../../src/modules/task/services/task-status-machine.service';

// §4.5 GET :id enrichment + §8.4 expectedVersion guard on /status chain
describe('Task detail enrichment + status version guard', () => {
  let svc: TaskService;
  const taskOf = (status: TaskStatus, version = 5) => ({
    id: 't1',
    creatorId: 'creator-1',
    status,
    version,
    updatedAt: new Date('2026-12-01T03:20:11Z'),
    deletedAt: null,
  });

  beforeEach(async () => {
    const manager = {
      findOne: jest.fn().mockResolvedValue(taskOf(TaskStatus.IN_PROGRESS)),
      create: jest.fn((x) => x),
      save: jest.fn(async (t) => t),
    };
    const dataSource = {
      query: jest.fn(),
      transaction: jest.fn(async (cb) => cb(manager)),
    };
    const repo = {
      findOne: jest.fn().mockResolvedValue(taskOf(TaskStatus.IN_PROGRESS)),
      createQueryBuilder: jest.fn(() => ({
        update: () => ({ set: () => ({ where: () => ({ execute: () => Promise.resolve({ affected: 1 }) }) }) }),
      })),
    };
    const module = await Test.createTestingModule({
      providers: [
        TaskService,
        { provide: getRepositoryToken(Task), useValue: repo },
        { provide: getRepositoryToken(TaskStatusHistory), useValue: { create: jest.fn(), save: jest.fn() } },
        { provide: TaskStatusMachineService, useValue: new TaskStatusMachineService() },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();
    svc = module.get(TaskService);
  });

  describe('§4.5 findOneDetail', () => {
    it('should_attach_nextStatuses_and_reasonRequired_false_for_todo', async () => {
      (svc as any).taskRepository.findOne.mockResolvedValueOnce(taskOf(TaskStatus.TODO));
      const detail = await svc.findOneDetail('t1');
      expect(detail.nextStatuses).toEqual([TaskStatus.IN_PROGRESS]);
      expect(detail.reasonRequired).toBe(false);
    });

    it('should_flag_reasonRequired_true_when_any_next_transition_needs_reason', async () => {
      // in_progress -> blocked / todo require reason
      const detail = await svc.findOneDetail('t1');
      expect(detail.nextStatuses).toEqual([
        TaskStatus.REVIEW,
        TaskStatus.BLOCKED,
        TaskStatus.TODO,
      ]);
      expect(detail.reasonRequired).toBe(true);
    });
  });

  describe('§8.4 /status expectedVersion guard', () => {
    it('should_409_VERSION_CONFLICT_when_status_version_mismatches', async () => {
      const err = await svc
        .updateStatus('t1', TaskStatus.REVIEW, { id: 'creator-1' }, 'user', 'r', 3)
        .catch((e) => e);
      expect(err).toBeInstanceOf(ConflictException);
      const body = err.getResponse();
      expect(body.error.code).toBe('VERSION_CONFLICT');
      expect(body.error.details.find((d) => d.field === 'currentVersion').message).toBe('5');
    });

    it('should_pass_when_status_version_matches', async () => {
      const result = await svc.updateStatus(
        't1',
        TaskStatus.REVIEW,
        { id: 'creator-1' },
        'user',
        'moving to review',
        5,
      );
      expect(result).toBeTruthy();
    });

    it('should_not_crash_when_expectedVersion_omitted_legacy_path', async () => {
      const result = await svc.updateStatus(
        't1',
        TaskStatus.REVIEW,
        { id: 'creator-1' },
        'user',
        'legacy caller',
      );
      expect(result).toBeTruthy();
    });
  });
});
