/**
 * BUG-V106-03 e2e penetration harness (architect acceptance standard for v1.0.7).
 *
 * Boots the REAL AppModule with the REAL pipeline from main.ts replicated:
 * global ValidationPipe (enableImplicitConversion: OFF since v1.0.7 fix)
 * — asserting the CONTRACT: non-string title is rejected 400 through the
 * full pipeline (BUG-V106-03 closed).
 *
 * TARGET DB: throwaway container baseline-pg2:5545/replay_check
 * (full baseline schema, zero users) — no shared environment touched.
 *
 * Flipped at v1.0.7 (architect item ③): global implicit conversion OFF +
 * explicit @Type(() => Number) on query DTOs; CURRENT-BUG probe deleted,
 * CONTRACT test active.
 */
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import request from 'supertest';

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.DB_HOST = 'localhost';
process.env.DB_PORT = '5545';
process.env.DB_USERNAME = 'admin';
process.env.DB_PASSWORD = 'admin123';
process.env.DB_DATABASE = 'replay_check';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-test-secret';

import { AppModule } from '../../src/app.module';
import { closeApp } from '../helpers/app-teardown';

describe('BUG-V106-03 e2e: full pipeline penetration (title object payload)', () => {
  let app: INestApplication;
  let token: string;
  const email = `e2e-${Date.now()}@example.com`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication(undefined, { logger: false });
    // replicate main.ts pipeline EXACTLY (helmet/cors/swagger irrelevant to pipes)
    app.setGlobalPrefix('api/v1');
    app.enableVersioning({ type: VersioningType.URI });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        // keep in sync with src/main.ts (P2 progress guard: explicit pin)
        transformOptions: { enableImplicitConversion: false },
      }),
    );
    await app.init();

    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password: 'E2ePass123!', name: 'e2e-pipeline-probe' });
    if (![200, 201].includes(reg.status)) {
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'E2ePass123!' });
      token = login.body?.data?.accessToken ?? login.body?.accessToken;
    } else {
      token = reg.body?.data?.accessToken ?? reg.body?.accessToken;
    }
    if (!token) throw new Error(`no token: reg=${reg.status} body=${JSON.stringify(reg.body).slice(0, 200)}`);
  });

  afterAll(async () => {
    if (app) await closeApp(app);
  });

  it('CONTRACT (v1.0.7): non-string title rejected 400 through FULL pipeline', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: { evil: 1 } });
    expect(res.status).toBe(400);
  });
});
