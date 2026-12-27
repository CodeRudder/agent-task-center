import { Injectable, Logger } from '@nestjs/common';

/**
 * v1.0.13 SSE批（T1-1传输层）— 连接注册表（scope稿md5 aebbb9f8会签口径）
 *
 * 契约（v1.0.13 SSE BE面，2026-12-06终裁）:
 * - notification.created = 纯失效信号 {id, type, createdAt}（FE收到即refetch，零业务载荷）
 * - heartbeat 20s（控制器层interval）；无replay（仅连接后live事件）
 * - 发布点 = NotificationService choke point，谓词 recipientUserId≠null（agent域收件不推用户流）
 * - 零新依赖（Node内建 Map/Set；不引socket.io/redis等）
 */
export interface NotificationInvalidationSignal {
  id: string;
  type: string;
  createdAt: Date;
}

type StreamListener = (signal: NotificationInvalidationSignal) => void;

@Injectable()
export class NotificationStreamService {
  private readonly logger = new Logger(NotificationStreamService.name);

  /** userId → 该用户全部live连接的监听器集合 */
  private readonly listeners = new Map<string, Set<StreamListener>>();

  /**
   * 注册监听器；返回解绑函数（幂等，重复调用安全）
   */
  subscribe(userId: string, listener: StreamListener): () => void {
    let set = this.listeners.get(userId);
    if (!set) {
      set = new Set<StreamListener>();
      this.listeners.set(userId, set);
    }
    set.add(listener);
    return () => {
      const current = this.listeners.get(userId);
      if (!current) {
        return;
      }
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(userId);
      }
    };
  }

  /**
   * 定向广播（仅投递该userId的live连接）；
   * 单个监听器异常不阻断其余投递（死连接自清理由控制器teardown负责）
   */
  publishToUser(userId: string, signal: NotificationInvalidationSignal): void {
    const set = this.listeners.get(userId);
    if (!set) {
      return;
    }
    for (const listener of [...set]) {
      try {
        listener(signal);
      } catch (error) {
        this.logger.warn(
          `stream listener failed for user=${userId}: ${String(error)}`,
        );
      }
    }
  }

  /** 观测用：某用户当前连接数（测试/QA断言） */
  connectionCount(userId: string): number {
    return this.listeners.get(userId)?.size ?? 0;
  }
}
