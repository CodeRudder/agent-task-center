import { SetMetadata } from '@nestjs/common';

export const ROLES_KEY = 'v5_roles';

/**
 * 角色要求装饰器（配合RolesGuard使用）
 * @example @Roles('admin') — 仅user JWT中role=admin可访问
 */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);
