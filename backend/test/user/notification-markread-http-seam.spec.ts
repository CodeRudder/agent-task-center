/**
 * NR-C8 mark-read HTTP级接缝钉（DTO-H验收门）— QA预写 v1（零commit）
 * ============================================================================
 * 状态   : 预写候终裁（PM 04:23令⑧QA项）；落点=backend/test/user/notification-markread-http-seam.spec.ts
 * 纪律   : 零commit——本文件在现行代码（DTO缺@IsArray）上 NR-C8 必红（单串载荷HTTP级放行→200），
 *          即缺口在位证明；必须与 dev1 dto fix + NR-C5翻钉 **同commit原子落**（防中间态红，AC-DTOH-2延伸）。
 * 依据锚 :
 *   - QA验收口径 v1.2 (0496b960) AC-DTOH-0/AC-DTOH-1：HTTP级live/in-process管道语义拒断言
 *   - architect scope v1.0 (c32b40f2) §一：DTO-H确认批
 *   - main.ts L31-40 在役全局管道锚：whitelist:true + forbidNonWhitelisted:true + transform:true
 *     （BUG-V106-03: implicit conversion disabled——本harness镜像此配置，漂移防护靠注释锚）
 *   - FE真实调用锚（C09纪律）：FE notification.service.ts L51 恒数组形状，运行时无单串触发路径=纯防御加固
 *   - 教训绑定：12-12 mentions 400 —— 契约验证必须HTTP级+ValidationPipe在役，service级mock≠HTTP级
 * 落地更名 : notification-markread-http-seam.spec.ts（jest默认pattern可拾取；预写版后缀.prerelease防误拾取）
 * live复验 : AC-DTOH-0 的 live curl 实锤（真端口+真前缀 /api/v1/notifications/mark-read）独立于本套件，
 *            本套件=in-process真ValidationPipe管道语义，两者构成HTTP级双证。
 * ============================================================================
 */
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import supertest from 'supertest';
import { NotificationController } from '../../src/modules/notification/notification.controller';
import { NotificationService } from '../../src/modules/notification/notification.service';
import { NotificationStreamService } from '../../src/modules/notification/notification-stream.service';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard';

describe('NotificationController mark-read HTTP seam (NR-C8, DTO-H gate)', () => {
  let app: INestApplication;
  const svc = {
    markAsRead: jest.fn().mockResolvedValue({ count: 2 }),
  };
  const UUID1 = '3f2a7c90-1111-4e2b-8c3d-9a1b2c3d4e5f';
  const UUID2 = '4f2a7c90-2222-4e2b-8c3d-9a1b2c3d4e5f';

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [NotificationController],
      providers: [
        { provide: NotificationService, useValue: svc },
        // 01bab72现役controller双依赖（index[1]=StreamService，SSE面）；mark-read路径不触达，空桩即可
        { provide: NotificationStreamService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        // guard穿透+user注入（认证/RBAC语义由auth套件覆盖；此处只验在役ValidationPipe层）
        canActivate: (ctx: any) => {
          ctx.switchToHttp().getRequest().user = { id: 'agent-uuid-1' };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    // ★ NR-C8核心：镜像 main.ts L31-40 在役全局管道（勿省略——省略即退化为无验证harness，断言失真）
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('NR-C8 非数组单串载荷→HTTP 400拒（DTO-H验收主断言；fix前必红=缺口在位证明）', async () => {
    // C09纪律FE形状对照：FE恒数组（notification.service.ts L51），单串=防御缺口仿真载荷
    const res = await supertest(app.getHttpServer())
      .post('/notifications/mark-read')
      .send({ notificationIds: UUID1 });
    expect(res.status).toBe(400);
    const msg = Array.isArray(res.body.message)
      ? res.body.message.join('; ')
      : String(res.body.message);
    expect(msg).toContain('notificationIds');
  });

  it('NR-C8b 合法数组载荷→200生效（正典行为对照钉，防修法误伤）', async () => {
    svc.markAsRead.mockClear();
    const res = await supertest(app.getHttpServer())
      .post('/notifications/mark-read')
      .send({ notificationIds: [UUID1, UUID2] });
    // 实测归正：Nest @Post()默认201（mark-read端点无@HttpCode装饰）；Swagger注200已于v1.0.20归正为201（P3-1，scope B）
    expect(res.status).toBe(201);
    expect(svc.markAsRead).toHaveBeenCalledWith([UUID1, UUID2], 'agent-uuid-1');
  });

  it('NR-C8c 幽灵键markAll→HTTP 400拒（forbidNonWhitelisted在役对照钉，NR-C6的HTTP面）', async () => {
    const res = await supertest(app.getHttpServer())
      .post('/notifications/mark-read')
      .send({ notificationIds: [UUID1], markAll: true });
    expect(res.status).toBe(400);
    const msg = Array.isArray(res.body.message)
      ? res.body.message.join('; ')
      : String(res.body.message);
    expect(msg).toContain('markAll');
  });
});
