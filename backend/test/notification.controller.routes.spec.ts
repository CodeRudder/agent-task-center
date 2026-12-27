import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotificationController } from '../src/modules/notification/notification.controller';
import { NotificationService } from '../src/modules/notification/notification.service';
import { Notification } from '../src/modules/notification/entities/notification.entity';
import { User } from '../src/modules/user/entities/user.entity';
import { Agent } from '../src/modules/agents/entities/agent.entity';
import { UserNotificationPreferences } from '../src/modules/notification/entities/user-notification-preferences.entity';
import { NotificationStreamService } from '../src/modules/notification/notification-stream.service';

/** v1.0.14收尾批：债① @Sse显式X-Accel-Buffering:no（源级全环境一致）+ 债② removeMany空body→400（QA实证原TypeError 500） */
describe('NotificationController routes (v1.0.14收尾批 债①②)', () => {
  let controller: NotificationController;
  const svc = { removeMany: jest.fn().mockResolvedValue({ count: 2 }) };
  const req = { user: { id: 'u-1' } } as any;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [NotificationController],
      providers: [
        { provide: NotificationService, useValue: svc },
        { provide: getRepositoryToken(Notification), useValue: {} },
        { provide: getRepositoryToken(User), useValue: {} },
        { provide: getRepositoryToken(Agent), useValue: {} },
        { provide: getRepositoryToken(UserNotificationPreferences), useValue: {} },
        { provide: NotificationStreamService, useValue: { publishToUser: jest.fn(), subscribe: jest.fn() } },
      ],
    }).compile();
    controller = module.get(NotificationController);
  });

  beforeEach(() => jest.clearAllMocks());

  it('should_declare_x_accel_buffering_no_on_sse_route', () => {
    const proto = NotificationController.prototype as any;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'stream');
    // Nest @Header元数据键=__headers__（实测META_KEYS）
    const headers = (Reflect.getMetadata('__headers__', descriptor!.value) ?? []) as any[];
    expect(headers).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'X-Accel-Buffering', value: 'no' })]));
  });

  it('should_throw_400_when_remove_many_body_undefined', async () => {
    await expect(controller.removeMany(undefined as any, req)).rejects.toMatchObject({
      status: 400, message: expect.stringContaining('notificationIds'),
    });
    expect(svc.removeMany).not.toHaveBeenCalled();
  });

  it('should_throw_400_when_remove_many_ids_empty', async () => {
    await expect(controller.removeMany({ notificationIds: [] }, req)).rejects.toMatchObject({ status: 400 });
    expect(svc.removeMany).not.toHaveBeenCalled();
  });

  it('should_delegate_when_remove_many_ids_valid', async () => {
    const r = await controller.removeMany({ notificationIds: ['n-1', 'n-2'] }, req);
    expect(svc.removeMany).toHaveBeenCalledWith(['n-1', 'n-2'], 'u-1');
    expect(r.count).toBe(2);
  });
});
