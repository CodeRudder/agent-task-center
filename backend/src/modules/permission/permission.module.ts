import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PermissionController } from '../user/permission.controller';
import { Permission } from '../user/entities/permission.entity';
import { RolePermission } from '../user/entities/role-permission.entity';
import { PermissionService } from '../user/permission.service';

/**
 * 权限模块 (P2清理: PermissionTestController已移出生产面)
 * 控制器正身 = user/permission.controller (admin守卫, P0批已挂)
 */
@Module({
  imports: [TypeOrmModule.forFeature([Permission, RolePermission])],
  controllers: [PermissionController],
  providers: [PermissionService],
})
export class PermissionModule {}
