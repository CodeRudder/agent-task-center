import { Test, TestingModule } from '@nestjs/testing';
import { CommentController } from '../src/modules/comment/comment.controller';
import { CommentService } from '../src/modules/comment/comment.service';

/**
 * V5.7 theirs-surface controller spec (switch ④).
 * Controller is a thin delegation layer: verify userId wiring (JWT req.user.id)
 * + service signature passthrough (theirs: userId-first on all mutators).
 */
describe('CommentController (V5.7 theirs surface)', () => {
  let controller: CommentController;
  const svc = {
    create: jest.fn().mockResolvedValue({ id: 'c1', content: 'x' }),
    findByTaskId: jest.fn().mockResolvedValue({ total: 0, page: 1, pageSize: 20, comments: [] }),
    update: jest.fn().mockResolvedValue({ id: 'c1', content: 'y' }),
    remove: jest.fn().mockResolvedValue(undefined),
  };
  const req = { user: { id: 'user-uuid-1' } } as any;
  const adminReq = { user: { id: 'user-uuid-1', role: 'admin' } } as any; // T2: read-gate bypass fixture

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CommentController],
    })
      .useMocker((token) => (token === CommentService ? svc : jest.fn()))
      .compile();
    controller = module.get(CommentController);
  });

  it('should_delegate_create_with_userid_first_when_user_comments', async () => {
    const dto = { content: 'hello', taskId: 'task-uuid-1', mentions: ['qa'] } as any;
    await controller.create(req, dto);
    expect(svc.create).toHaveBeenCalledWith({ id: 'user-uuid-1' }, dto);
  });

  it('should_delegate_findbytaskid_with_parsed_pagination_when_querying_task_comments', async () => {
    // T2: 4th arg = req (admin role bypasses the read gate, service call unchanged)
    await controller.findByTaskId('task-uuid-1', '3', '50', adminReq);
    expect(svc.findByTaskId).toHaveBeenCalledWith('task-uuid-1', 3, 50, {
      id: adminReq.user.id,
      role: adminReq.user.role,
    });
  });

  it('should_default_pagination_when_not_specified', async () => {
    await controller.findByTaskId('task-uuid-1', undefined, undefined, adminReq);
    expect(svc.findByTaskId).toHaveBeenCalledWith('task-uuid-1', 1, 20, {
      id: adminReq.user.id,
      role: adminReq.user.role,
    });
  });

  it('should_delegate_update_with_owner_userid_when_editing', async () => {
    await controller.update(req, 'c1', { content: 'y' } as any);
    expect(svc.update).toHaveBeenCalledWith('user-uuid-1', 'c1', { content: 'y' });
  });

  it('should_delegate_remove_with_owner_userid_when_deleting', async () => {
    const res = await controller.remove(req, 'c1');
    expect(svc.remove).toHaveBeenCalledWith('user-uuid-1', 'c1');
    expect(res).toEqual({ message: '评论已删除' });
  });
});
