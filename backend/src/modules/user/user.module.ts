import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserService } from './user.service';
import { UserController } from './user.controller';
import { User } from './entities/user.entity';
import { RolePermission } from './entities/role-permission.entity';
import { Permission } from './entities/permission.entity';

@Module({
  imports: [TypeOrmModule.forFeature([User, RolePermission, Permission])], // P0: user.service注入RolePermissionRepository(d7d9245)
  controllers: [UserController],
  providers: [UserService],
  exports: [UserService],
})
export class UserModule {}
