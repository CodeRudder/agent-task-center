import { TaskStatusMachineService } from '../../src/modules/task/services/task-status-machine.service';
import { TaskStatus } from '../../src/modules/task/entities/task.entity';
import { BadRequestException } from '@nestjs/common';

describe('TaskStatusMachineService.validateTransition error contract (§3.3)', () => {
  let machine: TaskStatusMachineService;

  beforeEach(() => {
    machine = new TaskStatusMachineService();
  });

  it('should_reject_illegal_transition_with_STATUS_TRANSITION_INVALID_code_and_nextStatuses', () => {
    // BUG-2026-12-09-01 三态口径: todo不能直跳completed（须经in_progress），非法流转400契约不变
    expect(() => machine.validateTransition(TaskStatus.TODO, TaskStatus.COMPLETED)).toThrow(BadRequestException);
    try {
      machine.validateTransition(TaskStatus.TODO, TaskStatus.COMPLETED);
    } catch (e) {
      const body = (e as BadRequestException).getResponse() as any;
      expect(body.message).toContain('STATUS_TRANSITION_INVALID');
      expect(body.error.code).toBe('STATUS_TRANSITION_INVALID');
      expect(body.error.details.from).toBe(TaskStatus.TODO);
      expect(body.error.details.requestedTo).toBe(TaskStatus.COMPLETED);
      expect(Array.isArray(body.error.details.nextStatuses)).toBe(true);
      expect(body.error.details.nextStatuses).toContain(TaskStatus.IN_PROGRESS);
      expect(body.error.details.nextStatuses).not.toContain(TaskStatus.COMPLETED);
    }
  });

  it('should_allow_in_progress_to_completed_direct_transition', () => {
    // BUG-2026-12-09-01: in_progress→completed直转放行（[标记完成]口径，保留expectedVersion乐观锁）
    expect(() => machine.validateTransition(TaskStatus.IN_PROGRESS, TaskStatus.COMPLETED)).not.toThrow();
  });

  it('should_reject_transition_from_completed_terminal_state', () => {
    // completed为终态: 无任何出边，reopen入口收敛
    expect(() => machine.validateTransition(TaskStatus.COMPLETED, TaskStatus.IN_PROGRESS)).toThrow(BadRequestException);
    expect(machine.getNextStatuses(TaskStatus.COMPLETED)).toEqual([]);
  });

  it('should_reject_same_status_transition_with_machine_code', () => {
    try {
      machine.validateTransition(TaskStatus.IN_PROGRESS, TaskStatus.IN_PROGRESS);
      fail('expected rejection');
    } catch (e) {
      const body = (e as BadRequestException).getResponse() as any;
      expect(body.error.code).toBe('STATUS_TRANSITION_INVALID');
    }
  });

  it('should_allow_legal_transition_without_throwing', () => {
    expect(() => machine.validateTransition(TaskStatus.TODO, TaskStatus.IN_PROGRESS)).not.toThrow();
  });
});
