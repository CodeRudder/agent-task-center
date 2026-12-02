import { TaskStatusMachineService } from '../../src/modules/task/services/task-status-machine.service';
import { TaskStatus } from '../../src/modules/task/entities/task.entity';
import { BadRequestException } from '@nestjs/common';

describe('TaskStatusMachineService.validateTransition error contract (§3.3)', () => {
  let machine: TaskStatusMachineService;

  beforeEach(() => {
    machine = new TaskStatusMachineService();
  });

  it('should_reject_illegal_transition_with_STATUS_TRANSITION_INVALID_code_and_nextStatuses', () => {
    expect(() => machine.validateTransition(TaskStatus.TODO, TaskStatus.DONE)).toThrow(BadRequestException);
    try {
      machine.validateTransition(TaskStatus.TODO, TaskStatus.DONE);
    } catch (e) {
      const body = (e as BadRequestException).getResponse() as any;
      expect(body.message).toContain('STATUS_TRANSITION_INVALID');
      expect(body.error.code).toBe('STATUS_TRANSITION_INVALID');
      expect(body.error.details.from).toBe(TaskStatus.TODO);
      expect(body.error.details.requestedTo).toBe(TaskStatus.DONE);
      expect(Array.isArray(body.error.details.nextStatuses)).toBe(true);
      expect(body.error.details.nextStatuses).toContain(TaskStatus.IN_PROGRESS);
      expect(body.error.details.nextStatuses).not.toContain(TaskStatus.DONE);
    }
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
