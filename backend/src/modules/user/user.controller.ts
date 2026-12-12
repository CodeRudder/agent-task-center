import { Controller, Get, Request, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { UserService } from './user.service';
import { User } from './entities/user.entity';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
export class UserController {
  constructor(private readonly userService: UserService) {}

  @Get('me')
  async getCurrentUser(@Request() req): Promise<User> {
    return this.userService.findById(req.user.id);
  }

  /** P0部署门(QA审计): 全量用户列表仅admin可见 */
  @UseGuards(RolesGuard)
  @Roles('admin')
  @Get()
  async findAll(): Promise<User[]> {
    return this.userService.findAll();
  }

  /**
   * v1.0.16 issue#3 mentions轻量端点（kickoff终裁④，scope§1.1）
   * - 登录态全员可用：仅全局JwtAuthGuard，无@Roles（P0审计门GET /users策略不变，§1.1b防修A阔B）
   * - 响应裸数组经全局信封：data=MentionCandidate[]（id/username/displayName零PII，AC-2）
   * - isActive过滤在service层（三硬门§1.2.1）
   */
  @Get('mentions')
  async findMentions(): Promise<Array<Pick<User, 'id' | 'username' | 'displayName'>>> {
    return this.userService.findMentions();
  }
}
