/**
 * BUG-V106-03 e2e penetration harness (architect acceptance standard for v1.0.7).
 *
 * Boots the REAL AppModule with the REAL pipeline from main.ts replicated:
 * global ValidationPipe (enableImplicitConversion: true) + route-level
 * strictBodyPipe — proving/disproving pipe execution order end-to-end
 * (architect: global pipes run BEFORE route pipes; type info is lost before
 * the strict pipe sees the value).
 *
 * TARGET DB: throwaway container baseline-pg2:5545/replay_check
 * (full baseline schema, zero users) — no shared environment touched.
 *
 * v1.0.7 flip procedure (architect item ③):
 *   when the real fix lands (global enableImplicitConversion OFF + explicit
 *   @Type(() => Number) on query DTOs), delete CURRENT-BUG test, unskip
 *   CONTRACT test. Suite must stay green before AND after flip pre-fix.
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
        transformOptions: { enableImplicitConversion: true },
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
    await app?.close();
  });

  it('CURRENT-BUG (v1.0.6 known): object title stringified by global pipe, 201', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: { evil: 1 } });
    expect([200, 201]).toContain(res.status); // architect-verified: passes validation as "[object Object]"
    expect(res.body?.data?.title ?? res.body?.title).toBe('[object Object]');
    // cleanup probe row
    const id = res.body?.data?.id ?? res.body?.id;
    if (id) await request(app.getHttpServer()).delete(`/api/v1/tasks/${id}`).set('Authorization', `Bearer ${token}`);
  });

  it.skip('CONTRACT (activate at v1.0.7): non-string title rejected 400 through FULL pipeline', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${token}`)
      .send({ title: { evil: 1 } });
    expect(res.status).toBe(400);
  });
});
