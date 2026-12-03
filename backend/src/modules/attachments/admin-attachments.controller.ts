import { Controller, Get, Post, Body, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { OrphanSweepService } from './orphan-sweep.service';

/**
 * 附件孤儿清扫管理面 (TD-004) — 用户面admin, RBAC保守默认
 */
@Controller('admin/attachments')
export class AdminAttachmentsController {
  constructor(private readonly sweeper: OrphanSweepService) {}

  @Get('orphans')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin') // TD-004: 清扫面admin限定(共享基础设施操作)
  async preview() {
    const report = await this.sweeper.scan();
    return { success: true, data: report };
  }

  @Post('orphans/sweep')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin') // 同上; body.dryRun=true可覆盖默认(env)只观测
  async sweep(@Body() body: { dryRun?: boolean }) {
    const result = await this.sweeper.sweep(body?.dryRun);
    return { success: true, data: result };
  }
}
