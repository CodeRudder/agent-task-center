import { Test } from '@nestjs/testing';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { TaskDependency, DependencyType } from '../../src/modules/task/entities/task-dependency.entity';
import { TaskDependencyService } from '../../src/modules/task/services/task-dependency.service';

/**
 * W2-B1 覆盖率补齐: TaskDependencyService 纯单测（基线行覆盖10%）
 * Mock Repository, 不触DB; 覆盖 create/findOne/update/remove/detectCycle/setDependencies 全分支
 */
describe('TaskDependencyService', () => {
  let svc: TaskDependencyService;
  let depRepo: {
    find: jest.Mock;
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    remove: jest.Mock;
  };

  const dep = (over: Partial<TaskDependency> = {}): TaskDependency =>
    ({
      id: 'dep-1',
      taskId: 'task-a',
      dependsOnTaskId: 'task-b',
      dependencyType: DependencyType.BLOCKING,
      isBlocking: true,
      autoResolve: false,
      resolveAfterHours: null,
      createdAt: new Date('2026-12-01T00:00:00Z'),
      updatedAt: new Date('2026-12-01T00:00:00Z'),
      ...over,
    }) as TaskDependency;

  beforeEach(async () => {
    depRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((x) => ({ ...x })),
      save: jest.fn(async (x) => (Array.isArray(x) ? x : { id: 'dep-new', ...x })),
      remove: jest.fn(async (x) => x),
    };
    const module = await Test.createTestingModule({
      providers: [
        TaskDependencyService,
        { provide: getRepositoryToken(TaskDependency), useValue: depRepo },
      ],
    }).compile();
    svc = module.get(TaskDependencyService);
  });

  describe('create', () => {
    it('should_create_and_save_when_no_cycle_and_no_duplicate', async () => {
      depRepo.find.mockResolvedValue([]); // detectCycle: task-b无前置 → 无环
      depRepo.findOne.mockResolvedValue(null); // 无重复

      const result = await svc.create({ taskId: 'task-a', dependsOnTaskId: 'task-b' } as any);

      expect(depRepo.create).toHaveBeenCalledWith({ taskId: 'task-a', dependsOnTaskId: 'task-b' });
      expect(depRepo.save).toHaveBeenCalledTimes(1);
      expect(result.taskId).toBe('task-a');
    });

    it('should_reject_with_400_when_direct_self_cycle_detected', async () => {
      const err = await svc
        .create({ taskId: 'task-a', dependsOnTaskId: 'task-a' } as any)
        .catch((e) => e);

      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toContain('Circular dependency detected');
      expect(err.message).toContain('task-a');
      expect(depRepo.save).not.toHaveBeenCalled();
    });

    it('should_reject_with_400_when_indirect_cycle_via_chain', async () => {
      // task-a -> task-b, 且 task-b -> task-a 已存在: detectCycle(task-a, task-b) 沿链回环
      depRepo.find.mockImplementation((opts: any) => {
        const q = (opts && opts.where) || {};
        if (q.taskId === 'task-b') return Promise.resolve([dep({ taskId: 'task-b', dependsOnTaskId: 'task-a' })]);
        return Promise.resolve([]);
      });

      const err = await svc
        .create({ taskId: 'task-a', dependsOnTaskId: 'task-b' } as any)
        .catch((e) => e);

      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toContain('task-b -> task-a');
    });

    it('should_reject_with_400_when_duplicate_dependency_exists', async () => {
      depRepo.find.mockResolvedValue([]); // 无环
      depRepo.findOne.mockResolvedValue(dep()); // 已存在同 task 对依赖

      const err = await svc
        .create({ taskId: 'task-a', dependsOnTaskId: 'task-b' } as any)
        .catch((e) => e);

      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.message).toBe('Dependency already exists');
      expect(depRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('findByTask', () => {
    it('should_return_dependencies_with_dependsOnTask_relation_when_task_has_deps', async () => {
      depRepo.find.mockResolvedValue([dep()]);
      const result = await svc.findByTask('task-a');
      expect(depRepo.find).toHaveBeenCalledWith({
        where: { taskId: 'task-a' },
        relations: ['dependsOnTask'],
      });
      expect(result).toHaveLength(1);
    });
  });

  describe('findOne', () => {
    it('should_return_dependency_when_found', async () => {
      depRepo.findOne.mockResolvedValue(dep());
      const result = await svc.findOne('dep-1');
      expect(result.id).toBe('dep-1');
    });

    it('should_throw_404_when_dependency_missing', async () => {
      const err = await svc.findOne('ghost').catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toContain('TaskDependency ghost not found');
    });
  });

  describe('update', () => {
    it('should_apply_only_defined_fields_when_partial_dto_passed', async () => {
      depRepo.findOne.mockResolvedValue(dep());
      await svc.update('dep-1', {
        dependencyType: DependencyType.RELATED,
        isBlocking: false,
        autoResolve: true,
        resolveAfterHours: 24,
      } as any);

      expect(depRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          dependencyType: DependencyType.RELATED,
          isBlocking: false,
          autoResolve: true,
          resolveAfterHours: 24,
        }),
      );
    });

    it('should_keep_existing_fields_when_dto_fields_undefined', async () => {
      depRepo.findOne.mockResolvedValue(dep({ isBlocking: true, resolveAfterHours: 5 }));
      await svc.update('dep-1', {} as any);

      expect(depRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ isBlocking: true, resolveAfterHours: 5 }),
      );
    });

    it('should_propagate_404_when_target_dependency_missing', async () => {
      const err = await svc.update('ghost', { isBlocking: false } as any).catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(depRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('should_remove_dependency_when_found', async () => {
      depRepo.findOne.mockResolvedValue(dep());
      await svc.remove('dep-1');
      expect(depRepo.remove).toHaveBeenCalledWith(expect.objectContaining({ id: 'dep-1' }));
    });

    it('should_throw_404_when_removing_missing_dependency', async () => {
      const err = await svc.remove('ghost').catch((e) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect(depRepo.remove).not.toHaveBeenCalled();
    });
  });

  describe('detectCycle', () => {
    it('should_report_no_cycle_when_dependency_graph_acyclic', async () => {
      depRepo.find.mockResolvedValue([]);
      const result = await svc.detectCycle('task-a', 'task-b');
      expect(result.hasCycle).toBe(false);
    });

    it('should_return_cycle_path_when_long_chain_loops_back', async () => {
      // task-a -> task-b -> task-c -> task-a
      depRepo.find.mockImplementation((opts: any) => {
        const q = (opts && opts.where) || {};
        const map: Record<string, string> = { 'task-b': 'task-c', 'task-c': 'task-a' };
        return Promise.resolve(map[q.taskId] ? [dep({ taskId: q.taskId, dependsOnTaskId: map[q.taskId] })] : []);
      });

      const result = await svc.detectCycle('task-a', 'task-b');
      expect(result.hasCycle).toBe(true);
      expect(result.cyclePath).toEqual(['task-b', 'task-c', 'task-a']);
    });

    it('should_not_revisit_nodes_when_diamond_graph_has_shared_descendant', async () => {
      // 菱形: task-b->task-c, task-b->task-d, task-c->task-d, task-d无前置 (visited防重入)
      depRepo.find.mockImplementation((opts: any) => {
        const q = (opts && opts.where) || {};
        const edges: Record<string, string[]> = {
          'task-b': ['task-c', 'task-d'],
          'task-c': ['task-d'],
        };
        const outs = edges[q.taskId] ?? [];
        return Promise.resolve(outs.map((d) => dep({ taskId: q.taskId, dependsOnTaskId: d })));
      });

      const result = await svc.detectCycle('task-a', 'task-b');
      expect(result.hasCycle).toBe(false);
    });
  });

  describe('setDependencies', () => {
    it('should_replace_all_dependencies_when_no_cycle_in_new_set', async () => {
      depRepo.find.mockResolvedValue([]); // 无环 + 无存量依赖
      const result = await svc.setDependencies('task-a', ['task-b', 'task-c']);

      expect(depRepo.remove).not.toHaveBeenCalled(); // 无存量可删
      expect(depRepo.create).toHaveBeenCalledTimes(2);
      expect(depRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          taskId: 'task-a',
          dependsOnTaskId: 'task-b',
          dependencyType: 'finish_to_start',
          isBlocking: true,
          autoResolve: false,
        }),
      );
      expect(depRepo.save).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(2);
    });

    it('should_delete_existing_dependencies_before_writing_new_set', async () => {
      depRepo.find
        .mockResolvedValueOnce([]) // cycle check task-b
        .mockResolvedValueOnce([dep(), dep({ id: 'dep-2' })]); // 存量依赖
      await svc.setDependencies('task-a', ['task-b']);

      expect(depRepo.remove).toHaveBeenCalledWith([expect.objectContaining({ id: 'dep-1' }), expect.objectContaining({ id: 'dep-2' })]);
    });

    it('should_skip_saving_when_new_dependency_set_empty', async () => {
      await svc.setDependencies('task-a', []);
      expect(depRepo.save).not.toHaveBeenCalled();
      expect(depRepo.create).not.toHaveBeenCalled();
    });

    it('should_reject_when_any_new_dependency_creates_cycle', async () => {
      depRepo.find.mockImplementation((opts: any) => {
        const q = (opts && opts.where) || {};
        if (q.taskId === 'task-b') return Promise.resolve([dep({ taskId: 'task-b', dependsOnTaskId: 'task-a' })]);
        return Promise.resolve([]);
      });

      const err = await svc.setDependencies('task-a', ['task-b']).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(depRepo.remove).not.toHaveBeenCalled(); // 先校验后删除, 失败不落库
    });
  });
});
