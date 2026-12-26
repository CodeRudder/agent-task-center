import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  IsHexColor,
  IsDefined,
  ValidateIf,
} from 'class-validator';

/**
 * BUG-2026-12-27-01同族修复（P2批2·审计#11）: UpdateCategoryDto 曾为
 * PartialType(CreateCategoryDto) —— PartialType 给全部字段叠 @IsOptional()，
 * 显式 null 跳过校验直通 Object.assign → categories.name/color（NOT NULL列）
 * → PG 23502 → 500。显式类化：NOT NULL列字段照 BUG-V106-01 title 先例
 * @ValidateIf+@IsDefined 显式拒null（undefined 缺省仍放行），nullable列保留 @IsOptional。
 */
export class UpdateCategoryDto {
  @ApiPropertyOptional({ description: '分类名称', example: '产品设计', maxLength: 50 })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'NAME_REQUIRED: name must not be null (NOT NULL column)' })
  @IsString()
  @MaxLength(50)
  name?: string;

  @ApiPropertyOptional({ description: '分类描述', required: false })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: '分类颜色（HEX格式）', example: '#10B981' })
  @ValidateIf((_, value) => value !== undefined)
  @IsDefined({ message: 'COLOR_REQUIRED: color must not be null (NOT NULL column)' })
  @IsHexColor()
  color?: string;
}
