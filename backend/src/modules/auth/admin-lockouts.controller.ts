import { Controller, Get, Param, Delete, UseGuards, Request } from '@nestjs/common';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { LockoutService } from './lockout.service';

/** 锁定管理面 (用户面admin, RBAC保守默认; 硬条件③: 手解锁审计) */
@Controller('admin/lockouts')
export class AdminLockoutsController {
  constructor(private readonly lockout: LockoutService) {}

  @Get(':email')
  @UseGuards(RolesGuard)
  @Roles('admin')
  async preview(@Param('email') email: string) {
    // TD-006: 返裸preview, 全局envelope单层包装(勿手工双包)
    return this.lockout.preview(email);
  }

  @Delete(':email')
  @UseGuards(RolesGuard)
  @Roles('admin') // 安全敏感高权动作 — trail由LockoutService.adminUnlock落日志
  async unlock(@Param('email') email: string, @Request() req: { user?: { id?: string; email?: string } }) {
    const operator = req.user?.email || req.user?.id || 'unknown';
    const removed = await this.lockout.adminUnlock(email, operator);
    // TD-006: 返裸payload, 全局envelope单层包装(勿手工双包)
    return { removed };
  }
}
