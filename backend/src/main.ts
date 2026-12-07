import { NestFactory } from '@nestjs/core';
import { ValidationPipe, VersioningType } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  // Security
  app.use(helmet());

  // CORS
  app.enableCors({
    origin: configService.get<string>('CORS_ORIGIN', 'http://localhost:5173'),
    credentials: true,
  });

  // API Prefix
  app.setGlobalPrefix(configService.get<string>('API_PREFIX', 'api/v1'));

  // Versioning
  app.enableVersioning({
    type: VersioningType.URI,
  });

  // Validation
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      // BUG-V106-03 fix (v1.0.7): implicit conversion disabled globally.
      // Numeric/boolean query params must carry explicit @Type(() => Number) /
      // bool-@Transform in their DTOs (implicit conversion stringified object
      // payloads BEFORE validation, letting "[object Object]" reach storage).
      //
      // P2 progress regression guard: the flag is pinned EXPLICITLY (not left
      // to the class-transformer default). The deployed v1.1.2 image ran with
      // enableImplicitConversion:true and silently coerced progress:"50" -> 50
      // past @IsInt. Any future transformOptions edit must keep this false.
      transformOptions: {
        enableImplicitConversion: false,
      },
    }),
  );

  // Swagger API Documentation
  const config = new DocumentBuilder()
    .setTitle('Agent Task Management API')
    .setDescription('API documentation for Agent Task Management System')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = configService.get<number>('PORT', 3000);
  await app.listen(port);

  console.log(`
  🚀 Application is running!
  📝 API: http://localhost:${port}/${configService.get('API_PREFIX', 'api/v1')}
  📚 Docs: http://localhost:${port}/api/docs
  `);
}

bootstrap();
