import { Expose } from 'class-transformer';
import { User } from '../entities/user.entity';

/**
 * BUG-V108-03 六字段安全投影（012§六 architect冻结口径）
 *
 * 任务 assignee / 评论 author 等关系面唯一合法的 User 出参形态：
 *   id / username / displayName / avatarUrl / role / isActive
 *
 * 边界说明：
 * - phone / feishuOpenId / preferences 不在此面；FE admin 用户管理页经
 *   user 模块直连端点合法消费（UserTable.tsx），该面不受本投影影响。
 * - email 属 PII，关系面不投放（FE 关系面仅消费 id+displayName，dev2 已核）。
 * - password 由实体级 @Exclude + 全局 ClassSerializerInterceptor 兜底剥离，
 *   本投影为键集纪律层（六字段精确出参），两层互为冗余。
 */
export class UserSummaryDto {
  @Expose() id!: string;
  @Expose() username!: string;
  @Expose() displayName!: string;
  @Expose() avatarUrl!: string | null;
  @Expose() role!: string;
  @Expose() isActive!: boolean;
}

/** User 实体 → 六字段安全投影（null 透传，assignee 可空语义不变） */
export function toUserSummary(user: User | null | undefined): UserSummaryDto | null {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl ?? null,
    role: user.role,
    isActive: user.isActive,
  };
}
