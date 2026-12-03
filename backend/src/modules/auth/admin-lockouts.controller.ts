import { Controller, Get, Param, Delete, UseGuards, Request } from '@nestjs/common';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { LockoutService } from './lockout.service';

/** 锁定管理面 (用户面admin, RBAC保守默认; 硬条件③: 手解锁审计) */
@Controller('admin/lockouts')
export class AdminLockoutsController {
  constructor(private readonly lockout: LockoutService) {}

  @Get(':email')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async preview(@Param('email') email: string) {
    return { success: true, data: await this.lockout.preview(email) };
  }

  @Delete(':email')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin') // 安全敏感高权动作 — trail由LockoutService.adminUnlock落日志
  async unlock(@Param('email') email: string, @Request() req: { user?: { id?: string; email?: string } }) {
    const operator = req.user?.email || req.user?.id || 'unknown';
    const removed = await this.lockout.adminUnlock(email, operator);
    return { success: true, data: { removed } };
  }
}
