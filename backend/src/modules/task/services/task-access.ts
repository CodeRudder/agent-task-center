/**
 * 任务级访问谓词 (TD-003/T1写面完整性, Architect终裁 2026-11-30)
 * canAccessTask = creator ∨ assignee ∨ admin — 全写面(update/updateProgress/updateStatus/评论)唯一谓词,
 * 读面可见性(T2)候PRD二向后再挂, 勿双轨
 */
export interface TaskAccessSubject {
  id: string;
  role?: string;
}

export interface TaskAccessTarget {
  creatorId: string;
  assigneeId: string | null;
}

export function canAccessTask(
  subject: TaskAccessSubject,
  task: TaskAccessTarget,
): boolean {
  return (
    task.creatorId === subject.id ||
    task.assigneeId === subject.id ||
    subject.role === 'admin'
  );
}
