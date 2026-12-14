import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { NotificationService } from '../../src/modules/notification/notification.service';
import { Notification } from '../../src/modules/notification/entities/notification.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { Agent } from '../../src/modules/agents/entities/agent.entity';
import { UserNotificationPreferences } from '../../src/modules/notification/entities/user-notification-preferences.entity';
import { NotificationStreamService } from '../../src/modules/notification/notification-stream.service';
import { QueryNotificationDto } from '../../src/modules/notification/dto/notification.dto';

/**
 * v1.0.23 F1: Notifications分页回显对齐回归钉（PM开线令2026-12-15 04:04；预研aa4cf107+需求e5307af0 AC×6）
 * 口径: GET /notifications回显{page,pageSize}=skip/take实际执行值（NPF-PG-1 tasks面task.service.ts:155同款模式）
 * - AC2默认: 无参→回显1/20（C1统一口径）
 * - AC3显式: page=2&pageSize=5→回显2/5（回显=实际执行值, skip/take链断言）
 * - AC3钳制: pageSize=150过界→DTO钳100→回显100（D-PG-2 C2口径: 钳制面回显钳后值）
 * - agent-plane解构子集{items,total}零回归面（加法式字段, sender-projection.spec.ts既有钉兜底投影语义不变）
 */
describe('NotificationService pagination echo (v1.0.23 F1, NPF-PG-1对位)', () => {
  let svc: NotificationService;
  let notificationRepo: { createQueryBuilder: jest.Mock; findOne: jest.Mock };
  let qb: any;

  const buildModule = () =>
    Test.createTestingModule({
      providers: [
        NotificationService,
        { provide: getRepositoryToken(Notification), useValue: notificationRepo },
        { provide: getRepositoryToken(User), useValue: {} },
        { provide: getRepositoryToken(Agent), useValue: {} },
        { provide: getRepositoryToken(UserNotificationPreferences), useValue: {} },
        NotificationStreamService,
      ],
    }).compile();

  beforeEach(async () => {
    jest.clearAllMocks();
    qb = {};
    const chain = ['where', 'andWhere', 'leftJoinAndSelect', 'orderBy', 'skip', 'take'];
    chain.forEach((m) => (qb[m] = jest.fn().mockReturnValue(qb)));
    qb.getCount = jest.fn().mockResolvedValue(0);
    qb.getMany = jest.fn().mockResolvedValue([]);
    notificationRepo = {
      createQueryBuilder: jest.fn(() => qb),
      findOne: jest.fn().mockResolvedValue(null),
    };
    svc = (await buildModule()).get(NotificationService);
  });

  it('should_echo_default_page_1_pageSize_20_when_query_empty', async () => {
    // AC2: 无参→DTO预填/解构默认1/20回显（C1统一口径）
    const result = await svc.findAll('u1', {} as any);
    expect(result).toMatchObject({ page: 1, pageSize: 20 });
    expect(Object.keys(result).sort()).toEqual(['items', 'page', 'pageSize', 'total']);
  });

  it('should_echo_effective_page_pageSize_when_explicit_params', async () => {
    // AC3: 显式2/5→回显2/5，且回显=skip/take实际执行值
    const result = await svc.findAll('u1', { page: 2, pageSize: 5 } as any);
    expect(result).toMatchObject({ page: 2, pageSize: 5 });
    expect(qb.skip).toHaveBeenCalledWith(5); // (2-1)*5
    expect(qb.take).toHaveBeenCalledWith(5);
  });

  it('should_echo_clamped_pageSize_100_when_dto_transform_applied', async () => {
    // AC3钳制面: 150过界→ClampPageSizeTransform钳100→回显100（D-PG-2 C2口径）
    const dto = plainToInstance(QueryNotificationDto, { page: '2', pageSize: '150' });
    expect(dto.pageSize).toBe(100);
    const result = await svc.findAll('u1', dto);
    expect(result).toMatchObject({ page: 2, pageSize: 100 });
    expect(qb.take).toHaveBeenCalledWith(100);
  });
});
