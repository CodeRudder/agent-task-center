import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Like, ILike, In } from 'typeorm';
import { User } from './entities/user.entity';
import { Permission } from './entities/permission.entity';
import { RolePermission } from './entities/role-permission.entity';
import { UserQueryDto, UserRole, UserStatus } from './dto';
import {
  UserListResponseDto,
  UserDetailResponseDto,
} from './dto/user-response.dto';

@Injectable()
export class UserService {
  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    @InjectRepository(Permission)
    private permissionRepository: Repository<Permission>,
    @InjectRepository(RolePermission)
    private rolePermissionRepository: Repository<RolePermission>,
  ) {}

  async findById(id: string): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id } });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({ where: { email } });
  }

  async findAll(): Promise<User[]> {
    return this.userRepository.find({
      select: ['id', 'username', 'email', 'displayName', 'role', 'createdAt'],
    });
  }

  /**
   * v1.0.16 issue#3: mention选择器轻量端点数据源（kickoff终裁④/scope§1.1）
   * - 仅登录态全员可用（控制器无@Roles，全局JwtAuthGuard把门）
   * - isActive:true 过滤（三硬门§1.2.1：禁用账号不可被@）
   * - 零PII：仅 id/username/displayName 三字段（AC-2红线，键集封闭由select保证）
   * - 返回裸数组，由全局TransformInterceptor统一信封（与GET /users行为全等）
   */
  async findMentions(): Promise<Array<Pick<User, 'id' | 'username' | 'displayName'>>> {
    return this.userRepository.find({
      select: ['id', 'username', 'displayName'],
      where: { isActive: true },
      order: { username: 'ASC' },
    });
  }

  async updateProfile(
    id: string,
    updateData: Partial<User>,
  ): Promise<User> {
    const user = await this.findById(id);
    Object.assign(user, updateData);
    return this.userRepository.save(user);
  }

  /**
   * 分页查询用户（支持筛选和搜索）
   */
  async findAllWithPagination(query: UserQueryDto): Promise<UserListResponseDto> {
    const { page = 1, pageSize = 20, role, status, search } = query;
    const skip = (page - 1) * pageSize;

    // 构建查询条件
    const queryBuilder = this.userRepository.createQueryBuilder('user');

    // 角色筛选
    if (role) {
      queryBuilder.andWhere('user.role = :role', { role });
    }

    // 状态筛选
    if (status) {
      if (status === 'active') {
        queryBuilder.andWhere('user.isActive = :isActive', { isActive: true });
      } else if (status === 'disabled') {
        queryBuilder.andWhere('user.isActive = :isActive', { isActive: false });
      }
    }

    // 搜索（用户名或邮箱）
    if (search) {
      queryBuilder.andWhere(
        '(user.username ILIKE :search OR user.email ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    // 排序和分页
    queryBuilder
      .orderBy('user.createdAt', 'DESC')
      .skip(skip)
      .take(pageSize);

    // 执行查询
    const [users, total] = await queryBuilder.getManyAndCount();

    return {
      users: users.map((user) => ({
        id: user.id,
        username: user.username,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        status: user.isActive ? 'active' : 'disabled',
        createdAt: user.createdAt,
        lastLoginAt: user.lastLoginAt,
      })),
      total,
      page,
      pageSize,
    };
  }

  /**
   * 更新用户角色
   */
  async updateUserRole(id: string, role: UserRole): Promise<{ success: boolean; message: string }> {
    const user = await this.findById(id);
    user.role = role;
    await this.userRepository.save(user);

    return {
      success: true,
      message: 'Role updated successfully',
    };
  }

  /**
   * 更新用户状态
   */
  async updateUserStatus(id: string, status: UserStatus): Promise<{ success: boolean; message: string }> {
    const user = await this.findById(id);
    user.isActive = status === 'active';
    await this.userRepository.save(user);

    return {
      success: true,
      message: 'Status updated successfully',
    };
  }

  /**
   * 获取用户详情（包含权限列表）
   */
  async getUserWithPermissions(id: string): Promise<UserDetailResponseDto> {
    const user = await this.findById(id);

    // 获取该用户的角色对应的权限
    const rolePermissions = await this.rolePermissionRepository.find({
      where: { role: user.role },
      relations: ['permission'],
    });

    const permissions = rolePermissions.map((rp) => ({
      id: rp.permission.id,
      name: rp.permission.name,
      resource: rp.permission.resourceType,
      action: rp.permission.action,
      description: rp.permission.description,
    }));

    return {
      id: user.id,
      username: user.username,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      status: user.isActive ? 'active' : 'disabled',
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      permissions,
    };
  }
}
