import 'reflect-metadata';
import { validateSync } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateTaskDto, UpdateTaskDto } from '../../src/modules/task/dto/task.dto';
import { UpdateTaskStatusDto } from '../../src/modules/task/dto/update-task-status.dto';

/**
 * v1.0.18 B1 契约钉（PM代位批次2，C09模式）——接缝#11/#12/#14 tasks三缝
 * 样板=auth-login-seam（2874640c，architect零偏离放行）。
 * FE调用链锚：taskService.createTask/post '/tasks'、updateTask/patch '/tasks/:id'
 * （含expectedVersion乐观锁+status禁改§4.4）、updateTaskStatus/patch '/tasks/:id/status'。
 */
describe('tasks三缝契约（FE taskService真实载荷形状）', () => {
  const validate = (cls: any, payload: any) => {
    const dto = plainToInstance(cls, payload);
    return validateSync(dto, { whitelist: true, forbidNonWhitelisted: true });
  };

  it('TC-1 接缝#11：FE最小载荷{title}应通过（createTask Partial<Task>路径）', () => {
    const errors = validate(CreateTaskDto, { title: '实现用户认证' });
    expect(errors).toHaveLength(0);
  });

  it('TC-2 接缝#11：title缺省应拒', () => {
    const errors = validate(CreateTaskDto, { priority: 'HIGH' });
    expect(errors.some((e) => e.property === 'title')).toBe(true);
  });

  it('TC-3 接缝#11：priority非枚举值应拒', () => {
    const errors = validate(CreateTaskDto, { title: 'x', priority: 'URGENT_X' });
    expect(errors.some((e) => e.property === 'priority')).toBe(true);
  });

  it('TC-4 接缝#11：assigneeId非UUID应拒', () => {
    const errors = validate(CreateTaskDto, { title: 'x', assigneeId: 'not-uuid' });
    expect(errors.some((e) => e.property === 'assigneeId')).toBe(true);
  });

  it('TC-5 接缝#11：白名单外字段应拒（progressPercent幽灵键钉）', () => {
    const errors = validate(CreateTaskDto, { title: 'x', progressPercent: 50 });
    expect(errors.some((e) => e.property === 'progressPercent')).toBe(true);
  });

  it('TC-6 接缝#12：expectedVersion缺省应拒（乐观锁必填VERSION_MISSING）', () => {
    const errors = validate(UpdateTaskDto, { title: '新标题' });
    expect(errors.some((e) => e.property === 'expectedVersion')).toBe(true);
  });

  it('TC-7 接缝#12：合法部分更新{expectedVersion,title}应通过（Merge Patch语义）', () => {
    const errors = validate(UpdateTaskDto, { expectedVersion: 3, title: '新标题' });
    expect(errors).toHaveLength(0);
  });

  it('TC-8 接缝#12：status存在应拒（§4.4 Defect B——PATCH /tasks/:id禁改状态）', () => {
    const errors = validate(UpdateTaskDto, { expectedVersion: 3, title: 'x', status: 'in_progress' });
    const statusError = errors.find((e) => e.property === 'status');
    expect(statusError).toBeDefined();
    expect(JSON.stringify(statusError?.constraints)).toContain('TASK_STATUS_IMMUTABLE_HERE');
  });

  it('TC-9 接缝#14：{status,expectedVersion}应通过（UpdateTaskStatusRequest FE形状）', () => {
    const errors = validate(UpdateTaskStatusDto, { status: 'in_progress', expectedVersion: 3 });
    expect(errors).toHaveLength(0);
  });

  it('TC-10 接缝#14：expectedVersion<1应拒', () => {
    const errors = validate(UpdateTaskStatusDto, { status: 'done', expectedVersion: 0 });
    expect(errors.some((e) => e.property === 'expectedVersion')).toBe(true);
  });

  it('TC-11 接缝#14：status非枚举应拒', () => {
    const errors = validate(UpdateTaskStatusDto, { status: 'archived_x', expectedVersion: 1 });
    expect(errors.some((e) => e.property === 'status')).toBe(true);
  });

  it('TC-12 接缝#14：reason可选字符串应通过（缺省亦通过已由TC-9证）', () => {
    // v13双线合一刷新：status='done'为TEST线旧口径——合并正典=PROD三态枚举(todo/in_progress/completed,
    // BUG2026120901TaskStatus3State已随v1.2.2在役)，改用合法值保持本测原意（reason可选性）
    const errors = validate(UpdateTaskStatusDto, { status: 'completed', expectedVersion: 1, reason: '验收通过' });
    expect(errors).toHaveLength(0);
  });
});
