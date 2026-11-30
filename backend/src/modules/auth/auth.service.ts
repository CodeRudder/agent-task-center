import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from '../user/entities/user.entity';
import { RegisterDto, LoginDto, AuthResponseDto } from './dto/auth.dto';
import { LockoutService } from './lockout.service';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private jwtService: JwtService,
    private lockout: LockoutService,
  ) {}

  async register(registerDto: RegisterDto): Promise<AuthResponseDto> {
    const { email, password, name } = registerDto;

    const existingUser = await this.userRepository.findOne({
      where: { email },
    });

    if (existingUser) {
      throw new UnauthorizedException('Email already registered');
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = this.userRepository.create({
      email,
      password: hashedPassword,
      displayName: name,
      username: name ? `${name.toLowerCase().replace(/[^a-z0-9]/g, '')}_${Date.now().toString(36)}` : `user_${Date.now().toString(36)}`,
    });

    await this.userRepository.save(user);

    const accessToken = this.generateToken(user);

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.displayName,
        role: user.role,
      },
    };
  }

  async login(loginDto: LoginDto, ip = 'unknown'): Promise<AuthResponseDto> {
    const { email, password } = loginDto;

    // 锁定前置检查 (Architect硬条件①: 存在/不存在用户同键域同行为, 防枚举oracle)
    await this.lockout.assertNotLocked(email, ip);

    const user = await this.userRepository.findOne({ where: { email } });

    if (!user) {
      await this.lockout.recordFailure(email, ip); // 硬条件①: 不存在名也计数
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      await this.lockout.recordFailure(email, ip);
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.lockout.clearFailures(email, ip);

    const accessToken = this.generateToken(user);

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.displayName,
        role: user.role,
      },
    };
  }

  async validateUser(email: string, password: string): Promise<User | null> {
    const user = await this.userRepository.findOne({ where: { email } });

    if (!user || !user.isActive) {
      return null;
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    
    if (!isPasswordValid) {
      return null;
    }

    return user;
  }

  async findById(userId: string): Promise<User | null> {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    
    if (!user || !user.isActive) {
      return null;
    }
    
    return user;
  }

  private generateToken(user: User): string {
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    return this.jwtService.sign(payload);
  }
}
