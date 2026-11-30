import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { APP_GUARD, APP_INTERCEPTOR, APP_FILTER } from '@nestjs/core';
import { RedisModule } from '@nestjs-modules/ioredis';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { UserPlaneThrottlerGuard } from './common/guards/user-plane-throttler.guard';
import { ApiAccessLogInterceptor } from './common/interceptors/api-access-log.interceptor';
import { TokenExpirySweeperService } from './modules/agents/services/token-expiry-sweeper.service';

// Modules
import { AuthModule } from './modules/auth/auth.module';
import { UserModule } from './modules/user/user.module';
import { TaskModule } from './modules/task/task.module';
import { CommentModule } from './modules/comment/comment.module';
import { AgentApiModule } from './modules/agent-api/agent-api.module';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { NotificationModule } from './modules/notification/notification.module';
import { AgentsModule } from './modules/agents/agents.module';
import { TemplatesModule } from './modules/templates/templates.module';

// Common
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';

// Config
import { databaseConfig } from './config/database.config';
import { redisConfig } from './config/redis.config';
import { appConfig } from './config/app.config';
import { jwtConfig } from './config/jwt.config';

@Module({
  imports: [
    RedisModule.forRootAsync({
      useFactory: () => ({
        // @nestjs-modules/ioredis 2.x要求嵌套options（扁平形状host/port会被忽略，
        // 客户端落到默认127.0.0.1:6379——容器内不可达，缓存静默失效）
        type: 'single' as const,
        options: {
          host: process.env.REDIS_HOST || 'localhost',
          port: Number(process.env.REDIS_PORT || 6379),
          // PROD启用requirepass时注入REDIS_PASSWORD（TEST/DEV无密码直连）
          ...(process.env.REDIS_PASSWORD ? { password: process.env.REDIS_PASSWORD } : {}),
          maxRetriesPerRequest: 2,
          lazyConnect: false,
          enableOfflineQueue: false,
        },
      }),
    }),
    // Configuration
    ConfigModule.forRoot({
      isGlobal: true,
      load: [appConfig, databaseConfig, redisConfig, jwtConfig],
      envFilePath: ['../.env', '.env'],
    }),

    // Database
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        type: 'postgres',
        host: configService.get<string>('database.host'),
        port: configService.get<number>('database.port'),
        username: configService.get<string>('database.username'),
        password: configService.get<string>('database.password'),
        database: configService.get<string>('database.database'),
        entities: [__dirname + '/**/*.entity{.ts,.js}'],
        synchronize: false,
        logging: configService.get<string>('NODE_ENV') === 'development',
        autoLoadEntities: true,
      }),
      inject: [ConfigService],
    }),

    // Rate Limiting - 10 requests per minute
    ScheduleModule.forRoot(),

    ThrottlerModule.forRoot([
      {
        ttl: 60000, // 1 minute in milliseconds
        limit: 10, // 10 requests per minute
      },
    ]),

    // Feature Modules
    AuthModule,
    UserModule,
    TaskModule,
    CommentModule,
    NotificationModule,
    AgentApiModule,
  AttachmentsModule,
    AgentsModule,
    TemplatesModule,
  ],
  providers: [
    // Global Filters
    {
      provide: APP_FILTER,
      useClass: HttpExceptionFilter,
    },
    // Global Interceptors
    {
      provide: APP_INTERCEPTOR,
      useClass: TransformInterceptor,
    },
    // Token expiry sweeper (V5 Sprint 2)
    TokenExpirySweeperService,
    // Agent API access log (PRD 5.2, token-redacted)
    {
      provide: APP_INTERCEPTOR,
      useClass: ApiAccessLogInterceptor,
    },
    // Global Guards - JWT Authentication
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    // Global Guards - Rate Limiting (user plane only; agent-api has its own)
    {
      provide: APP_GUARD,
      useClass: UserPlaneThrottlerGuard,
    },
  ],
})
export class AppModule {}
