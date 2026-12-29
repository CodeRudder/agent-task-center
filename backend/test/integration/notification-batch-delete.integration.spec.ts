import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { getRepositoryToken } from '@nestjs/typeorm';
import { In } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { Notification } from '../../src/modules/notification/entities/notification.entity';
import { closeApp } from '../helpers/app-teardown';

/**
 * BUG-2026-12-06-01(P1) 真SQL路径集成断言（PM修复令2026-12-06 21:29——mock层盖不住绑定期行为）。
 *
 * 缺陷：removeMany/markAsRead裸数组绑单参 → postgres 22P02（uuid cast fail）→ 批删500。
 * 修复：In()谓词（commit 095eecc）。本spec走TEST库(5433/agent_task_test)真库真HTTP链：
 * 若谓词回退为裸数组绑定，本批断言将复现22P02使回归红——即回归锁的"真SQL路径"补位。
 * 同族：批读mark-read（同根因模式）+ 单删204幂等（P3-01口径）+ 越权403归属过滤。
 */
describe('Notification batch delete/read real SQL path (BUG-2026-12-06-01, 22P02)', () => {
  let app: INestApplication;
  let token: string;
  let foreignToken: string;
  let userId: string;
  let foreignUserId: string;
  const runId = Date.now();

  beforeAll(async () => {
    process.env.DB_PORT = '5433';
    process.env.DB_DATABASE = 'agent_task_test';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();

    const mk = async (tag: string) => {
      const email = `bdx_${runId}_${tag}@sprint.local`;
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ email, password: 'Test123!@#', name: `BDX ${tag}` })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Test123!@#' })
        .expect(201);
      return login.body.data.accessToken;
    };
    token = await mk('owner');
    foreignToken = await mk('foreign');

    const ds = app.get(DataSource);
    const own = await ds.query(`SELECT id FROM users WHERE email = $1`, [
      `bdx_${runId}_owner@sprint.local`,
    ]);
    const foreign = await ds.query(`SELECT id FROM users WHERE email = $1`, [
      `bdx_${runId}_foreign@sprint.local`,
    ]);
    userId = own[0].id;
    foreignUserId = foreign[0].id;
  });

  afterAll(async () => {
    await closeApp(app);
  });

  const seedNotification = async (title: string, recipientUserId = userId) => {
    const repo = app.get(getRepositoryToken(Notification));
    return repo.save(
      repo.create({
        recipientUserId,
        type: 'system_message',
        title,
        content: null,
      } as any),
    );
  };

  it('should_batch_delete_two_owned_notifications_over_real_sql_path_without_22p02', async () => {
    const n1 = await seedNotification(`bdx batch a ${runId}`);
    const n2 = await seedNotification(`bdx batch b ${runId}`);

    const res = await request(app.getHttpServer())
      .delete('/api/v1/notifications')
      .set('Authorization', `Bearer ${token}`)
      .send({ notificationIds: [n1.id, n2.id] })
      .expect(200);

    expect(res.body?.data?.count).toBe(2);

    const repo = app.get(getRepositoryToken(Notification));
    const left = await repo.find({ where: { id: In([n1.id, n2.id]) } });
    expect(left).toHaveLength(0);
  });

  it('should_batch_mark_read_over_real_sql_path_same_root_pattern', async () => {
    const n3 = await seedNotification(`bdx read a ${runId}`);
    const n4 = await seedNotification(`bdx read b ${runId}`);

    const res = await request(app.getHttpServer())
      .post('/api/v1/notifications/mark-read')
      .set('Authorization', `Bearer ${token}`)
      .send({ notificationIds: [n3.id, n4.id] })
      .expect(201); // POST默认201（控制器未改状态码，契约不变）

    expect(res.body?.data?.count).toBe(2);

    const repo = app.get(getRepositoryToken(Notification));
    const rows = await repo.find({ where: { id: In([n3.id, n4.id]) } });
    expect(rows.every((r: Notification) => r.isRead && r.readAt !== null)).toBe(true);
  });

  it('should_keep_batch_delete_403_for_existing_foreign_ids_and_leave_rows_intact', async () => {
    const foreignRow = await seedNotification(`bdx foreign ${runId}`, foreignUserId);

    await request(app.getHttpServer())
      .delete('/api/v1/notifications')
      .set('Authorization', `Bearer ${token}`)
      .send({ notificationIds: [foreignRow.id] })
      .expect(403);

    const repo = app.get(getRepositoryToken(Notification));
    const left = await repo.findOne({ where: { id: foreignRow.id } });
    expect(left).not.toBeNull();
  });

  it('should_return_204_twice_for_repeated_single_delete_idempotent_p3_01', async () => {
    const n5 = await seedNotification(`bdx idem ${runId}`);

    await request(app.getHttpServer())
      .delete(`/api/v1/notifications/${n5.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    await request(app.getHttpServer())
      .delete(`/api/v1/notifications/${n5.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);
  });
});
