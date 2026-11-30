import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../auth.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private configService: ConfigService,
    private authService: AuthService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('jwt.secret') || 'your-super-secret-jwt-key-change-in-production',
    });
  }

  async validate(payload: any) {
    // V5 (Architect Review P2): agent_access短JWT仅限Agent API平面（经ApiTokenGuard），
    // 用户平面（全局JWT守卫路径）直接拒绝，杜绝跨平面凭证误用
    if (payload?.type === 'agent_access') {
      throw new ForbiddenException('agent_access JWT is only valid on the agent API');
    }

    const user = await this.authService.findById(payload.sub);

    if (!user) {
      throw new UnauthorizedException('Invalid token');
    }

    return {
      id: user.id,
      email: user.email,
      name: user.displayName,
      role: user.role,
    };
  }
}
