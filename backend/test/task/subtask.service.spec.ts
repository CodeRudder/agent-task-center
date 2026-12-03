import { Test } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Subtask } from '../../src/modules/task/entities/subtask.entity';
import { Task } from '../../src/modules/task/entities/task.entity';
import { SubtaskService } from '../../src/modules/task/services/subtask.service';

/**
 * W2-B1 覆盖率补齐: SubtaskService 纯单测（基线行覆盖23%）
 * Mock双Repository; 重点覆盖进度重算四舍五入/边界与404分支
 */
describe('SubtaskService', () => {
  let svc: SubtaskService;
  let subtaskRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };
  let taskRepo: { findOne: jest.Mock; update: jest.Mock };

  const sub = (over: Partial<Subtask> = {}): Subtask =>
    ({
      id: 'st-1',
      taskId: 'task-a',
      title: 'step',
      completed: false,
      sortOrder: 0,
      ...over,
    }) as Subtask;

  beforeEach(async () => {
    subtaskRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((x) => ({ ...x })),
      save: jest.fn(async (x) => ({ id: 'st-new', ...x })),
      remove: jest.fn(async (x) => x),
    };
    taskRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 'task-a' }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const module = await Test.createTestingModule({
      providers: [
        SubtaskService,
        { provide: getRepositoryToken(Subtask), useValue: subtaskRepo },
        { provide: getRepositoryToken(Task), useValue: taskRepo },
      ],
    }).compile();
    svc = module.get(SubtaskService);
  });

  describe('create', () => {
    it('should_throw_404_when_parent_task_missing', async () => {
      taskRepo.findOne.mockResolvedValue(null);
      const err = await svc.create({ taskId: 'ghost', title: 'x' } as any).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toContain('Task ghost not found');
      expect(subtaskRepo.save).not.toHaveBeenCalled();
    });

    it('should_create_save_and_recalculate_progress_when_task_exists', async () => {
      subtaskRepo.find.mockResolvedValue([sub({ completed: true })]); // 重算时1/1完成

      const result = await svc.create({ taskId: 'task-a', title: 'new step' } as any);

      expect(subtaskRepo.create).toHaveBeenCalledWith({ taskId: 'task-a', title: 'new step' });
      expect(taskRepo.update).toHaveBeenCalledWith('task-a', { progress: 100 });
      expect(result.title).toBe('new step');
    });
  });

  describe('findByTask', () => {
    it('should_return_subtasks_ordered_by_sortOrder_asc', async () => {
      subtaskRepo.find.mockResolvedValue([sub({ sortOrder: 1 })]);
      const result = await svc.findByTask('task-a');
      expect(subtaskRepo.find).toHaveBeenCalledWith({
        where: { taskId: 'task-a' },
        order: { sortOrder: 'ASC' },
      });
      expect(result).toHaveLength(1);
    });
  });

  describe('findOne', () => {
    it('should_return_subtask_when_found', async () => {
      subtaskRepo.findOne.mockResolvedValue(sub());
      const result = await svc.findOne('st-1');
      expect(result.id).toBe('st-1');
    });

    it('should_throw_404_when_subtask_missing', async () => {
      const err = await svc.findOne('ghost').catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toContain('Subtask ghost not found');
    });
  });

  describe('update', () => {
    it('should_merge_dto_and_recalculate_task_progress_when_saved', async () => {
      subtaskRepo.findOne.mockResolvedValue(sub({ completed: false }));
      // 更新后重算: 该task下2条, 1条完成 → round(1/2*100)=50
      subtaskRepo.find.mockResolvedValue([sub({ completed: true }), sub({ id: 'st-2', completed: false })]);

      await svc.update('st-1', { completed: true, title: 'renamed' } as any);

      expect(subtaskRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'st-1', completed: true, title: 'renamed' }),
      );
      expect(taskRepo.update).toHaveBeenCalledWith('task-a', { progress: 50 });
    });

    it('should_propagate_404_when_updating_missing_subtask', async () => {
      const err = await svc.update('ghost', { completed: true } as any).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(subtaskRepo.save).not.toHaveBeenCalled();
      expect(taskRepo.update).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('should_remove_and_recalculate_remaining_progress', async () => {
      subtaskRepo.findOne.mockResolvedValue(sub({ completed: true }));
      // 删除后仅剩1条未完成 → progress=0
      subtaskRepo.find.mockResolvedValue([sub({ id: 'st-2', completed: false })]);

      await svc.remove('st-1');

      expect(subtaskRepo.remove).toHaveBeenCalledWith(expect.objectContaining({ id: 'st-1' }));
      expect(taskRepo.update).toHaveBeenCalledWith('task-a', { progress: 0 });
    });

    it('should_propagate_404_when_removing_missing_subtask', async () => {
      const err = await svc.remove('ghost').catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(subtaskRepo.remove).not.toHaveBeenCalled();
    });
  });

  describe('updateTaskProgress (via private recalc on mutations)', () => {
    it('should_round_fractional_progress_half_up_when_partial_completion', async () => {
      subtaskRepo.findOne.mockResolvedValue(sub());
      subtaskRepo.find.mockResolvedValue([sub({ completed: true }), sub({ id: 'st-2' }), sub({ id: 'st-3' })]);
      // 1/3 → round(33.33)=33
      await svc.update('st-1', { completed: true } as any);
      expect(taskRepo.update).toHaveBeenCalledWith('task-a', { progress: 33 });
    });

    it('should_round_two_thirds_to_67_when_two_of_three_completed', async () => {
      subtaskRepo.findOne.mockResolvedValue(sub());
      subtaskRepo.find.mockResolvedValue([sub({ completed: true }), sub({ id: 'st-2', completed: true }), sub({ id: 'st-3' })]);
      // 2/3 → round(66.67)=67
      await svc.update('st-1', { completed: true } as any);
      expect(taskRepo.update).toHaveBeenCalledWith('task-a', { progress: 67 });
    });

    it('should_skip_task_progress_write_when_no_subtasks_remain', async () => {
      subtaskRepo.findOne.mockResolvedValue(sub({ completed: true }));
      subtaskRepo.find.mockResolvedValue([]); // 删光后无子任务
      await svc.remove('st-1');
      expect(taskRepo.update).not.toHaveBeenCalled();
    });
  });
});
