import { Module, NestModule, MiddlewareConsumer, ClassSerializerInterceptor } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD, APP_INTERCEPTOR, APP_FILTER } from '@nestjs/core';
import { RedisModule } from '@nestjs-modules/ioredis';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { UserPlaneThrottlerGuard } from './common/guards/user-plane-throttler.guard';
import { ApiAccessLogInterceptor } from './common/interceptors/api-access-log.interceptor';
import { ApiAccessLog } from './modules/agents/entities/api-access-log.entity';
import { Agent } from './modules/agents/entities/agent.entity';
import { TokenExpirySweeperService } from './modules/agents/services/token-expiry-sweeper.service';

// Modules (ADR-003集成: auth平面=ours, 功能平面=theirs)
import { AuthModule } from './modules/auth/auth.module';
import { UserModule } from './modules/user/user.module';
import { TaskModule } from './modules/task/task.module';
import { CommentModule } from './modules/comment/comment.module';
import { AgentApiModule } from './modules/agent-api/agent-api.module';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { TagModule } from './modules/tag/tag.module';
import { CategoryModule } from './modules/category/category.module';
import { StatisticsModule } from './modules/statistics/statistics.module';
import { NotificationModule } from './modules/notification/notification.module';
import { AgentsModule } from './modules/agents/agents.module';
import { AdminModule } from './modules/admin/admin.module';
import { VoteModule } from './modules/vote/vote.module';
import { PermissionModule } from './modules/permission/permission.module';
import { ProjectModule } from './modules/project/project.module';
import { TemplatesModule } from './modules/templates/templates.module';

// Common
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { XssFilterMiddleware } from './common/middleware/xss-filter.middleware';
import { AppController } from './app.controller';

// Config
import { databaseConfig } from './config/database.config';
import { redisConfig } from './config/redis.config';
import { appConfig } from './config/app.config';
import { jwtConfig } from './config/jwt.config';

/**
 * v1.0.20 D-429-1/2: env原始形态=string（ConfigService无schema不转型）。
 * 数值化+合法性钳制: 非有限/非正数→回落默认; 正数→floor取整。
 * 不变量: 默认60000ms/10与原硬编码一致; ms语义不变。
 */
export function toPositiveInt(raw: unknown, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

@Module({
  imports: [
    // Redis认证缓存 (ADR-002; 嵌套options为2.x API要求, 扁平形状会静默失效)
    RedisModule.forRootAsync({
      useFactory: () => ({
        type: 'single' as const,
        options: {
          host: process.env.REDIS_HOST || 'localhost',
          port: Number(process.env.REDIS_PORT || 6379),
          ...(process.env.REDIS_PASSWORD ? { password: process.env.REDIS_PASSWORD } : {}),
          maxRetriesPerRequest: 2,
          lazyConnect: false,
          enableOfflineQueue: false,
        },
      }),
    }),

    ScheduleModule.forRoot(),

    // Configuration
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, databaseConfig, redisConfig, jwtConfig],
      envFilePath: ['../.env', '.env'],
    }),

    // Database
    TypeOrmModule.forFeature([ApiAccessLog, Agent]), // APP_INTERCEPTOR(全局拦截器)挂AppModule上下文, 需在此注册其Repository
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('database.host'),
        port: configService.get<number>('database.port'),
        username: configService.get<string>('database.username'),
        password: configService.get<string>('database.password'),
        database: configService.get<string>('database.database'),
        migrations: [__dirname + '/database/migrations/*{.ts,.js}', __dirname + '/migrations/*{.ts,.js}'], // 双目录注册(bootstrap v3前置: src/migrations V5.4/5.6/5.7链纳入PROD migration:run)
        // ⚠️ 附条件(architect 2026-12-04): 若未来启用本侧migrationsRun=true，须将data-source.ts的启动断言(migrations目录非空校验)同步移植到bootstrap——防CLI断言不覆盖app侧迁移路径
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
        synchronize: false, // 禁用自动建表（BUG-V5-03/04教训：schema只走迁移文件）
        logging: configService.get<string>('NODE_ENV') === 'development',
        autoLoadEntities: true,
      }),
      inject: [ConfigService],
    }),

    // Rate Limiting (用户面全局基线, agent平面由UserPlaneThrottlerGuard豁免后自管)
    // v1.0.7: 阈值env化 — THROTTLE_TTL_MS / THROTTLE_LIMIT，默认值=原硬编码(60s/10)，行为不变
    // v1.0.20 D-429-1/2修复: env原始值恒为string（ConfigModule无validationSchema）→
    //   throttler storage `Date.now() + ttl`遇string=拼接 → expiresAt≈+5700年 →
    //   Retry-After恒定1.797e14非delta-seconds + 桶永不过期不复位（QA R1双缺陷同根）。
    //   此处强制Number化, 语义契约不变（ms/正整数/默认60000/10）。
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => [
        {
          ttl: toPositiveInt(configService.get('THROTTLE_TTL_MS'), 60000),
          limit: toPositiveInt(configService.get('THROTTLE_LIMIT'), 10),
        },
      ],
    }),

    // Feature Modules
    AuthModule,
    UserModule,
    TaskModule,
    CommentModule,
    TagModule,
    CategoryModule,
    StatisticsModule,
    NotificationModule,
    AgentApiModule,
    AttachmentsModule,
    AgentsModule,
    AdminModule,
    VoteModule,
    PermissionModule,
    ProjectModule,
    TemplatesModule,
  ],
  controllers: [AppController],
  providers: [
    // Global Filters
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    // Global Interceptors
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    // Agent API access log (PRD 5.2, token-redacted)
    { provide: APP_INTERCEPTOR, useClass: ApiAccessLogInterceptor },
    // BUG-V108-03: ClassSerializer为最内层(数组末位=贴近handler)——先剥@Exclude字段, 再进access log与信封
    { provide: APP_INTERCEPTOR, useClass: ClassSerializerInterceptor },
    // Token expiry sweeper (V5 Sprint 2)
    TokenExpirySweeperService,
    // Global Guards - JWT Authentication
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Global Guards - Rate Limiting (user plane only; agent-api has its own)
    { provide: APP_GUARD, useClass: UserPlaneThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(XssFilterMiddleware).forRoutes('*');
  }
}
