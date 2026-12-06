import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotificationService } from '../../src/modules/notification/notification.service';
import { Notification } from '../../src/modules/notification/entities/notification.entity';
import { User } from '../../src/modules/user/entities/user.entity';
import { Agent, AgentStatus } from '../../src/modules/agents/entities/agent.entity';
import { UserNotificationPreferences } from '../../src/modules/notification/entities/user-notification-preferences.entity';
import { NotificationStreamService } from '../../src/modules/notification/notification-stream.service';

/**
 * v1.0.11批①: notifications list/详情 sender投影锁（PM开工令2026-12-04 19:51）
 * 口径: V108-03六字段白名单 {id,username,displayName,role,avatarUrl,isActive}
 * - user域(senderUserId)→UserSummaryDto; agent域(senderAgentId)→AgentSummaryDto同形
 * - 双空=系统通知→sender null
 * - raw senderUser关系键零投放; token哈希/email等PII零投放
 * - 详情不再加载raw recipient关系（列上recipientUserId已够鉴权）
 */
const USER_FIELDS = ['id', 'username', 'displayName', 'avatarUrl', 'role', 'isActive'];

const userSender = {
  id: 'a0000000-0000-0000-0000-000000000001',
  username: 'alice',
  displayName: 'Alice',
  avatarUrl: 'https://x/a.png',
  role: 'admin',
  isActive: true,
  email: 'alice@corp.io',
  passwordHash: '$2b$10$secret',
  phone: '13800000000',
};

const agentSender = {
  id: 'b0000000-0000-0000-0000-000000000001',
  name: 'dev1',
  role: 'worker_agent',
  status: AgentStatus.ONLINE,
  apiTokenHash: 'tok_hash_secret',
  type: 'DEVELOPER',
};

describe('NotificationService sender projection (v1.0.11批①, V108-03六字段)', () => {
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
    qb.getCount = jest.fn().mockResolvedValue(1);
    qb.getMany = jest.fn().mockResolvedValue([]);
    notificationRepo = {
      createQueryBuilder: jest.fn(() => qb),
      findOne: jest.fn().mockResolvedValue(null),
    };
    svc = (await buildModule()).get(NotificationService);
  });

  it('should_project_user_domain_sender_to_exact_six_field_whitelist_on_list', async () => {
    const row: any = { id: 'n1', senderUserId: userSender.id, senderAgentId: null, senderUser: userSender, sender: null };
    qb.getMany.mockResolvedValue([row]);

    const { items } = await svc.findAll('u1', {} as any);
    expect(items).toHaveLength(1);
    expect(Object.keys(items[0].sender).sort()).toEqual([...USER_FIELDS].sort());
    expect(items[0].sender).toMatchObject({ id: userSender.id, username: 'alice', displayName: 'Alice', role: 'admin', isActive: true });
    expect((items[0] as any).senderUser).toBeUndefined();
    expect((items[0] as any).senderUserId).toBeUndefined();
    expect((items[0] as any).senderAgentId).toBeUndefined();
    expect(JSON.stringify(items[0].sender)).not.toContain('alice@corp.io');
    expect(JSON.stringify(items[0].sender)).not.toContain('passwordHash');
    expect(JSON.stringify(items[0].sender)).not.toContain('13800000000');
  });

  it('should_project_agent_domain_sender_to_same_six_field_shape_on_list', async () => {
    const row: any = { id: 'n2', senderUserId: null, senderAgentId: agentSender.id, senderUser: null, sender: agentSender };
    qb.getMany.mockResolvedValue([row]);

    const { items } = await svc.findAll('u1', {} as any);
    expect(Object.keys(items[0].sender).sort()).toEqual([...USER_FIELDS].sort());
    expect(items[0].sender).toMatchObject({ id: agentSender.id, username: 'dev1', displayName: 'dev1', role: 'worker_agent', isActive: true, avatarUrl: null });
    expect(JSON.stringify(items[0].sender)).not.toContain('tok_hash_secret');
    expect((items[0] as any).senderUser).toBeUndefined();
    expect((items[0] as any).senderUserId).toBeUndefined();
    expect((items[0] as any).senderAgentId).toBeUndefined();
  });

  it('should_report_offline_agent_as_inactive_in_sender_projection', async () => {
    const row: any = { id: 'n3', senderUserId: null, senderAgentId: agentSender.id, senderUser: null, sender: { ...agentSender, status: AgentStatus.OFFLINE } };
    qb.getMany.mockResolvedValue([row]);
    const { items } = await svc.findAll('u1', {} as any);
    expect((items[0].sender as any).isActive).toBe(false);
  });

  it('should_render_system_notification_sender_as_null_when_both_sender_columns_empty', async () => {
    const row: any = { id: 'n4', senderUserId: null, senderAgentId: null, senderUser: null, sender: null };
    qb.getMany.mockResolvedValue([row]);
    const { items } = await svc.findAll('u1', {} as any);
    expect(items[0].sender).toBeNull();
  });

  it('should_preload_both_sender_relations_on_list_query', async () => {
    
    await svc.findAll('u1', {} as any);
    expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('notification.senderUser', 'senderUser');
    expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('notification.sender', 'senderAgent');
  });

  it('should_project_sender_on_detail_and_drop_raw_recipient_relation', async () => {
    const row: any = { id: 'n5', recipientUserId: 'u1', senderUserId: userSender.id, senderAgentId: null, senderUser: userSender, sender: null };
    notificationRepo.findOne.mockResolvedValue(row);

    const detail = await svc.findOne('n5', 'u1');
    expect(notificationRepo.findOne).toHaveBeenCalledWith({ where: { id: 'n5' }, relations: ['senderUser', 'sender', 'relatedTask'] });
    expect(detail.sender).toMatchObject({ id: userSender.id, username: 'alice' });
    expect(Object.keys(detail.sender).sort()).toEqual([...USER_FIELDS].sort());
    expect((detail as any).senderUser).toBeUndefined();
    expect((detail as any).senderUserId).toBeUndefined();
    expect((detail as any).senderAgentId).toBeUndefined();
    expect((detail as any).recipient).toBeUndefined();
  });

  it('should_project_agent_sender_on_detail_with_whitelist_keys', async () => {
    const row: any = { id: 'n6', recipientUserId: 'u1', senderUserId: null, senderAgentId: agentSender.id, senderUser: null, sender: agentSender };
    notificationRepo.findOne.mockResolvedValue(row);
    const detail = await svc.findOne('n6', 'u1');
    expect(Object.keys(detail.sender).sort()).toEqual([...USER_FIELDS].sort());
    expect(JSON.stringify(detail.sender)).not.toContain('tok_hash_secret');
  });

  // 注记a卫生批（PM令2026-12-05 14:31）: 纯spread投影，源实体零变异锁
  it('should_not_mutate_source_entity_on_list_projection_v1012_hygiene', async () => {
    const row: any = { id: 'n7', senderUserId: userSender.id, senderAgentId: null, senderUser: userSender, sender: null };
    qb.getMany.mockResolvedValue([row]);

    await svc.findAll('u1', {} as any);
    expect(row.sender).toBeNull();                    // 源实体sender未被覆写为user summary
    expect(row.senderUserId).toBe(userSender.id);     // 源实体raw列未被delete
    expect(row.senderUser).toBe(userSender);          // 源实体关系未被delete
  });

  it('should_not_mutate_source_entity_on_detail_projection_v1012_hygiene', async () => {
    const row: any = { id: 'n8', recipientUserId: 'u1', senderUserId: null, senderAgentId: agentSender.id, senderUser: null, sender: agentSender };
    notificationRepo.findOne.mockResolvedValue(row);

    await svc.findOne('n8', 'u1');
    expect(row.sender).toBe(agentSender);             // 源实体sender未被覆写为agent summary
    expect(row.senderAgentId).toBe(agentSender.id);   // 源实体raw列未被delete
    expect(row.senderUser).toBeNull();
  });

  it('should_self_fetch_managed_entity_for_update_and_project_response_v1012_hygiene', async () => {
    const managed: any = { id: 'n9', recipientUserId: 'u1', isRead: false, senderUserId: null, senderAgentId: null, senderUser: null, sender: null };
    notificationRepo.findOne.mockReset();
    notificationRepo.findOne.mockResolvedValueOnce(managed);
    (notificationRepo as any).save = jest.fn(async (e) => ({ ...e, isRead: true }));

    const result = await svc.update('n9', { isRead: true }, 'u1');
    expect(notificationRepo.findOne).toHaveBeenCalledWith({ where: { id: 'n9' }, relations: ['senderUser', 'sender', 'relatedTask'] });
    expect(managed.isRead).toBe(true);                // 变异落在受管实体上
    expect((result as any).senderUserId).toBeUndefined();  // 响应零raw键（update口径同详情）
  });

  it('should_self_fetch_managed_entity_for_remove_v1012_hygiene', async () => {
    const managed: any = { id: 'n10', recipientUserId: 'u1', senderUserId: null, senderAgentId: null, senderUser: null, sender: null };
    notificationRepo.findOne.mockReset();
    notificationRepo.findOne.mockResolvedValueOnce(managed);
    (notificationRepo as any).remove = jest.fn(async () => undefined);

    await svc.remove('n10', 'u1');
    expect(notificationRepo.findOne).toHaveBeenCalledWith({ where: { id: 'n10' } });
    expect((notificationRepo as any).remove).toHaveBeenCalledWith(managed);
  });
});
