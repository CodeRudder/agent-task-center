import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import supertest from 'supertest';
import Redis from 'ioredis';
import { getRedisConnectionToken } from '@nestjs-modules/ioredis';
import { LockoutService } from '../../src/modules/auth/lockout.service';
import { AdminLockoutsController } from '../../src/modules/auth/admin-lockouts.controller';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../src/modules/auth/guards/roles.guard';

// Lesson #13: controller参数装饰层只有真HTTP e2e能验 —
// 回归锁死 P2(c6a8046): unlock第二参数必须有@Request()注入(缺装饰器=undefined→500)
describe('AdminLockoutsController (HTTP binding e2e)', () => {
  let app: INestApplication;
  const redis = { get: jest.fn(), del: jest.fn(), ttl: jest.fn() };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AdminLockoutsController],
      providers: [LockoutService, { provide: getRedisConnectionToken('default'), useValue: redis }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true }) // v1.0.9 P2: 路由补JwtAuthGuard — harness穿透(认证语义由auth套件覆盖)
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true }) // RBAC语义由roles.guard.spec覆盖; 此处只验参数绑定层
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('should_DELETE_unlock_200_without_500_even_with_undefined_req_user', async () => {
    redis.del.mockResolvedValue(1);
    // operator链在guard-through场景落'unknown' — 关键断言: 路由200而非500(req.user炸)
    const res = await supertest(app.getHttpServer()).delete('/admin/lockouts/x@sprint.local');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: { removed: true } });
    expect(redis.del).toHaveBeenCalledWith('lockout:lock:user:x@sprint.local');
  });

  it('should_GET_preview_200', async () => {
    redis.get.mockResolvedValue('1');
    redis.ttl.mockResolvedValue(900);
    const res = await supertest(app.getHttpServer()).get('/admin/lockouts/y@sprint.local');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ locked: true, ttlSec: 900 });
  });
});
