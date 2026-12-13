import { IsOptional, IsInt, Min, IsString, IsIn } from 'class-validator';
import { Type } from 'class-transformer';
import { ClampPageTransform, ClampPageSizeTransform } from '../../../common/utils/pagination.util';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UserQueryDto {
  @ApiPropertyOptional({
    description: '页码',
    default: 1,
    minimum: 1,
  })
  // v1.0.21 C2: page<1钳1（原@Min拒绝）; 非整数→400
  @IsOptional()
  @Type(() => Number)
  @ClampPageTransform()
  @IsInt({ message: '页码必须是整数' })
  page?: number = 1;

  @ApiPropertyOptional({
    description: '每页数量',
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  // v1.0.21 C2: >100钳100（原@Max拒绝）; <1/非整数→400
  @IsOptional()
  @Type(() => Number)
  @ClampPageSizeTransform()
  @IsInt({ message: '每页数量必须是整数' })
  @Min(1, { message: '每页数量最小为1' })
  pageSize?: number = 20;

  @ApiPropertyOptional({
    description: '按角色筛选',
    enum: ['admin', 'project_manager', 'user'],
  })
  @IsOptional()
  @IsString()
  @IsIn(['admin', 'project_manager', 'user'], {
    message: '角色必须是 admin、project_manager 或 user',
  })
  role?: string;

  @ApiPropertyOptional({
    description: '按状态筛选',
    enum: ['active', 'disabled'],
  })
  @IsOptional()
  @IsString()
  @IsIn(['active', 'disabled'], {
    message: '状态必须是 active 或 disabled',
  })
  status?: string;

  @ApiPropertyOptional({
    description: '搜索关键词（用户名或邮箱）',
  })
  @IsOptional()
  @IsString()
  search?: string;
}
