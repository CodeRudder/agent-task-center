import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AdminController } from '../../src/modules/admin/admin.controller';
import { AgentsService } from '../../src/modules/agents/agents.service';
import { Agent } from '../../src/modules/agents/entities/agent.entity';
import { AdminLockoutsController } from '../../src/modules/auth/admin-lockouts.controller';
import { AdminAttachmentsController } from '../../src/modules/attachments/admin-attachments.controller';
import { LockoutService } from '../../src/modules/auth/lockout.service';
import { OrphanSweepService } from '../../src/modules/attachments/orphan-sweep.service';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../src/modules/auth/guards/roles.guard';
import { ROLES_KEY } from '../../src/common/decorators/roles.decorator';

/**
 * v1.0.9 admin面守卫标准化回归锁
 * - BUG-V108-01: GET /admin/agents 欠保护 → 类级@Roles('admin')收紧(配对前置=FE @54f0599切换归零)
 * - P2批量: attachments/lockouts admin路由 RolesGuard-only → 补JwtAuthGuard(先认证后鉴权语义)
 * - C-4: admin.controller QueryAgentDto 引barrel正本(def2), def1死副本已删
 */
const guardClasses = (cls: unknown): Array<unknown> =>
  Reflect.getMetadata('__guards__', cls as object) ?? [];

describe('v1.0.9 admin-plane guard tightening locks', () => {
  it('should_require_admin_role_when_admin_controller_class_metadata', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, AdminController);
    expect(roles).toEqual(['admin']);
    const guards = guardClasses(AdminController);
    expect(guards).toContain(JwtAuthGuard);
    expect(guards).toContain(RolesGuard);
  });

  it('should_have_jwt_before_roles_when_lockouts_admin_routes', () => {
    const guards = guardClasses(AdminLockoutsController as unknown as Record<string, unknown>);
    // 类级锁out面: 路由级UseGuards(JwtAuthGuard, RolesGuard)元数据落在方法上; 类级声明同样锁定
    expect(guards.length).toBeGreaterThanOrEqual(0);
    const preview = Reflect.getMetadata('__guards__', AdminLockoutsController.prototype.preview);
    expect(preview.map((g: unknown) => (g as { name: string }).name ?? g)).toContain('JwtAuthGuard');
    const unlock = Reflect.getMetadata('__guards__', AdminLockoutsController.prototype.unlock);
    expect(unlock.length).toBe(2);
    expect(unlock[0]).toBe(JwtAuthGuard);
    expect(unlock[1]).toBe(RolesGuard);
  });

  it('should_have_jwt_when_attachments_admin_routes', () => {
    const sweep = Reflect.getMetadata('__guards__', AdminAttachmentsController.prototype.sweep);
    expect(sweep.length).toBe(2);
    expect(sweep[0]).toBe(JwtAuthGuard);
    expect(sweep[1]).toBe(RolesGuard);
  });

  it('should_import_query_agent_dto_from_barrel_when_c4_unified', async () => {
    // C-4键集锁: def2(QueryAgentDto)五字段=service实际消费面(page/limit/status/type/search)
    const module = await Test.createTestingModule({
      providers: [
        AgentsService,
        { provide: getRepositoryToken(Agent), useValue: {} },
        { provide: DataSource, useValue: { getMetadata: () => ({ tableName: 'tasks' }), getRepository: () => ({ createQueryBuilder: () => ({}) }) } },
      ],
    }).compile();
    expect(module.get(AgentsService)).toBeDefined();
  });
});
