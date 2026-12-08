import { Injectable, BadRequestException } from "@nestjs/common";
import { TaskStatus } from "../entities/task.entity";

export interface StatusTransitionResult {
  allowed: boolean;
  reason?: string;
}

@Injectable()
export class TaskStatusMachineService {
  private readonly transitionRules: Record<TaskStatus, TaskStatus[]>;

  constructor() {
    // 初始化状态流转规则
    // BUG-2026-12-09-01 (P1): V4→V5 三态收敛（V5.0-UI-spec L26/L147，PM 2026-11-30终版）。
    // todo→[标记开始]→in_progress→[标记完成]→completed（直转放行，保留expectedVersion乐观锁）；
    // completed为终态（nextStatuses=[]）；review/blocked 已删除，reopen走编辑modal口径不入状态机。
    this.transitionRules = {
      [TaskStatus.TODO]: [TaskStatus.IN_PROGRESS],
      [TaskStatus.IN_PROGRESS]: [TaskStatus.COMPLETED],
      [TaskStatus.COMPLETED]: [],
    };
  }

  /**
   * 检查状态流转是否合法
   */
  canTransition(from: TaskStatus, to: TaskStatus): StatusTransitionResult {
    // 状态相同时不允许变更
    if (from === to) {
      return {
        allowed: false,
        reason: "状态未发生变化",
      };
    }

    // 检查是否允许流转
    const allowedTargets = this.transitionRules[from];
    if (!allowedTargets || !allowedTargets.includes(to)) {
      return {
        allowed: false,
        reason: `不允许从 ${from} 流转到 ${to}`,
      };
    }

    return { allowed: true };
  }

  /**
   * 获取允许的下一个状态列表
   */
  getNextStatuses(current: TaskStatus): TaskStatus[] {
    return this.transitionRules[current] || [];
  }

  /**
   * 验证状态流转（抛出异常）
   */
  validateTransition(from: TaskStatus, to: TaskStatus): void {
    const result = this.canTransition(from, to);
    if (!result.allowed) {
      // v5-task-edit-api §3.3: machine-readable error contract — carry
      // STATUS_TRANSITION_INVALID code + allowed nextStatuses so clients can
      // self-recover without a second GET (QA matrix round 2026-12-01).
      throw new BadRequestException({
        message: `STATUS_TRANSITION_INVALID: ${result.reason}`,
        error: {
          code: 'STATUS_TRANSITION_INVALID',
          message: result.reason,
          details: {
            from,
            requestedTo: to,
            nextStatuses: this.getNextStatuses(from),
          },
        },
      });
    }
  }

  /**
   * 检查是否需要填写原因
   */
  requireReason(from: TaskStatus, to: TaskStatus): boolean {
    // 三态口径（BUG-2026-12-09-01）：无必填原因流转。字段保留供未来变更流程复用，
    // 429/400契约不受影响（reason为可选输入）。
    const requireReasonTransitions: Array<[TaskStatus, TaskStatus]> = [];

    return requireReasonTransitions.some(([f, t]) => f === from && t === to);
  }
}
