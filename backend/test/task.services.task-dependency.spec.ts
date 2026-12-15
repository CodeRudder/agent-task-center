import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TaskDependencyService } from '../src/modules/task/services/task-dependency.service';
import { TaskDependency } from '../src/modules/task/entities/task-dependency.entity';

/**
 * F3-T1 test expansion (architect ranking 2026-12-15, ranking reason = highest correctness risk):
 * detectCycle ring-detection positive/negative paths + setDependencies batch reset contract + CRUD seams.
 * Pin contracts, not implementation details (readback discipline).
 */

type DepsByTask = Record<string, string[]>;

function makeRepo(depsByTask: DepsByTask) {
  const stored: TaskDependency[] = [];
  return {
    stored,
    find: jest.fn(({ where }: { where: { taskId: string } }) =>
      Promise.resolve(
        (depsByTask[where.taskId] ?? []).map((dependsOnTaskId) => ({
          taskId: where.taskId,
          dependsOnTaskId,
        })),
      ),
    ),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((x: Partial<TaskDependency>) => x as TaskDependency),
    save: jest.fn(async (x: TaskDependency | TaskDependency[]) =>
      Array.isArray(x) ? x : { ...x, id: x.id ?? "dep-1" },
    ),
    remove: jest.fn(async (x: TaskDependency | TaskDependency[]) => x),
  };
}

async function buildService(repo: ReturnType<typeof makeRepo>) {
  const module = await Test.createTestingModule({
    providers: [
      TaskDependencyService,
      { provide: getRepositoryToken(TaskDependency), useValue: repo },
    ],
  }).compile();
  return module.get(TaskDependencyService);
}

describe("TaskDependencyService.detectCycle (F3-T1)", () => {
  it("should_return_hasCycle_false_when_chain_does_not_reach_target", async () => {
    const svc = await buildService(makeRepo({ B: ["C"], C: ["D"] }));
    await expect(svc.detectCycle("A", "B")).resolves.toEqual({ hasCycle: false });
  });

  it("should_detect_direct_two_node_cycle", async () => {
    const svc = await buildService(makeRepo({ B: ["A"] }));
    const r = await svc.detectCycle("A", "B");
    expect(r.hasCycle).toBe(true);
    expect(r.cyclePath).toEqual(["B", "A"]);
  });

  it("should_detect_multi_hop_cycle", async () => {
    const svc = await buildService(makeRepo({ B: ["C"], C: ["A"] }));
    const r = await svc.detectCycle("A", "B");
    expect(r.hasCycle).toBe(true);
    expect(r.cyclePath).toEqual(["B", "C", "A"]);
  });

  it("should_terminate_on_re_converging_diamond_paths", async () => {
    const svc = await buildService(makeRepo({ B: ["C", "X"], C: ["X"] }));
    await expect(svc.detectCycle("T", "B")).resolves.toEqual({ hasCycle: false });
  });
});

describe("TaskDependencyService.create (F3-T1)", () => {
  const dto = { taskId: "A", dependsOnTaskId: "B" };

  it("should_reject_when_new_dependency_would_form_cycle", async () => {
    const repo = makeRepo({ B: ["A"] });
    const svc = await buildService(repo);
    await expect(svc.create(dto as never)).rejects.toThrow(BadRequestException);
    await expect(svc.create(dto as never)).rejects.toThrow(/Circular dependency detected/);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("should_reject_duplicate_dependency_before_persist", async () => {
    const repo = makeRepo({});
    repo.findOne.mockResolvedValue({ id: "dup-1", taskId: "A", dependsOnTaskId: "B" });
    const svc = await buildService(repo);
    await expect(svc.create(dto as never)).rejects.toThrow(new BadRequestException("Dependency already exists"));
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("should_persist_dependency_when_no_cycle_and_no_duplicate", async () => {
    const repo = makeRepo({});
    const svc = await buildService(repo);
    const out = await svc.create(dto as never);
    expect(repo.create).toHaveBeenCalledWith(dto);
    expect(repo.save).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject(dto);
  });
});

describe("TaskDependencyService.findOne/update/remove (F3-T1)", () => {
  const existing = {
    id: "dep-1",
    taskId: "A",
    dependsOnTaskId: "B",
    dependencyType: "blocking",
    isBlocking: true,
    autoResolve: false,
    resolveAfterHours: 2,
  };

  it("should_throw_not_found_when_dependency_missing", async () => {
    const svc = await buildService(makeRepo({}));
    await expect(svc.findOne("missing")).rejects.toThrow(new NotFoundException("TaskDependency missing not found"));
  });

  it("should_apply_only_provided_fields_on_update", async () => {
    const repo = makeRepo({});
    repo.findOne.mockResolvedValue({ ...existing });
    const svc = await buildService(repo);
    const out = await svc.update("dep-1", { isBlocking: false } as never);
    expect(out.isBlocking).toBe(false);
    expect(out.dependencyType).toBe("blocking");
    expect(out.autoResolve).toBe(false);
    expect(out.resolveAfterHours).toBe(2);
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ id: "dep-1", isBlocking: false }));
  });

  it("should_remove_existing_dependency", async () => {
    const repo = makeRepo({});
    repo.findOne.mockResolvedValue({ ...existing });
    const svc = await buildService(repo);
    await expect(svc.remove("dep-1")).resolves.toBeUndefined();
    expect(repo.remove).toHaveBeenCalledWith(expect.objectContaining({ id: "dep-1" }));
  });
});

describe("TaskDependencyService.setDependencies (F3-T1)", () => {
  it("should_reject_and_preserve_existing_deps_when_any_target_forms_cycle", async () => {
    const repo = makeRepo({ C: ["A"] });
    const svc = await buildService(repo);
    await expect(
      svc.setDependencies("A", ["C"]),
    ).rejects.toThrow(/Circular dependency detected/);
    expect(repo.remove).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("should_replace_all_dependencies_with_defaults_on_valid_set", async () => {
    const repo = makeRepo({});
    const svc = await buildService(repo);
    const created = await svc.setDependencies("A", ["B", "C"]);
    expect(created).toHaveLength(2);
    for (const dep of created) {
      expect(dep).toMatchObject({ autoResolve: false, isBlocking: true });
    }
    expect(repo.save).toHaveBeenCalledTimes(1);
    expect(repo.save).toHaveBeenCalledWith(created);
  });

  it("should_clear_all_dependencies_when_given_empty_list", async () => {
    const repo = makeRepo({});
    repo.find.mockResolvedValueOnce([]);
    const svc = await buildService(repo);
    const out = await svc.setDependencies("A", []);
    expect(out).toEqual([]);
    expect(repo.save).not.toHaveBeenCalled();
  });

describe("TaskDependencyService.remainder seams (F3-T1)", () => {
  it("should_load_dependencies_with_depends_on_task_relation", async () => {
    const repo = makeRepo({ A: ["B"] });
    const svc = await buildService(repo);
    const out = await svc.findByTask("A");
    expect(repo.find).toHaveBeenCalledWith({ where: { taskId: "A" }, relations: ["dependsOnTask"] });
    expect(out).toEqual([{ taskId: "A", dependsOnTaskId: "B" }]);
  });

  it("should_apply_all_four_fields_when_fully_specified_on_update", async () => {
    const repo = makeRepo({});
    repo.findOne.mockResolvedValue({
      id: "dep-1", dependencyType: "blocking", isBlocking: true, autoResolve: false, resolveAfterHours: 0,
    });
    const svc = await buildService(repo);
    const out = await svc.update("dep-1", {
      dependencyType: "related", isBlocking: false, autoResolve: true, resolveAfterHours: 24,
    } as never);
    expect(out).toMatchObject({ dependencyType: "related", isBlocking: false, autoResolve: true, resolveAfterHours: 24 });
    expect(repo.save).toHaveBeenCalledTimes(1);
  });

  it("should_delete_previous_dependencies_before_saving_replacement", async () => {
    const repo = makeRepo({});
    const oldDeps = [
      { taskId: "A", dependsOnTaskId: "Z" },
      { taskId: "A", dependsOnTaskId: "Y" },
    ];
    repo.find
      .mockResolvedValueOnce([])      // detectCycle(B) chain lookup
      .mockResolvedValueOnce(oldDeps); // existing deps for task A
    const svc = await buildService(repo);
    await svc.setDependencies("A", ["B"]);
    expect(repo.remove).toHaveBeenCalledWith(oldDeps);
    const removeOrder = repo.remove.mock.invocationCallOrder[0];
    const saveOrder = repo.save.mock.invocationCallOrder[0];
    expect(removeOrder).toBeLessThan(saveOrder);
  });
});
});
