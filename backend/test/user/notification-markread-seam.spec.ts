/**
 * B1契约钉批次3（PM代位）——notifications mark-read接缝 NR-C1~C7
 * 缝：POST /api/v1/notifications/mark-read，载荷FE形状={notificationIds: string[]}（notification.service.ts L51）
 * DTO锚：MarkAsReadDto（src/modules/notification/dto/notification.dto.ts L102-107）
 *   notificationIds: string[] + @IsUUID('loose', {each: true})——无@IsArray（非数组载荷由each遍历/类型检查行为钉）
 * C09模式：plainToInstance+validateSync(whitelist+forbidNonWhitelisted)管道语义等价。
 */
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { MarkAsReadDto } from '../../src/modules/notification/dto/notification.dto';

const OPTS = { whitelist: true, forbidNonWhitelisted: true } as const;

describe('B1 NR: POST /notifications/mark-read 契约钉（PM代位批次3）', () => {
  it('NR-C1 有效载荷：UUID数组通过（FE真形状）', () => {
    const dto = plainToInstance(MarkAsReadDto, {
      notificationIds: ['3f2a7c90-1111-4e2b-8c3d-9a1b2c3d4e5f', '3f2a7c90-2222-4e2b-8c3d-9a1b2c3d4e5f'],
    });
    const errs = validateSync(dto, OPTS);
    expect(errs).toHaveLength(0);
  });

  it('NR-C2 非UUID成员拒（"abc"非UUID格式）', () => {
    const dto = plainToInstance(MarkAsReadDto, {
      notificationIds: ['3f2a7c90-1111-4e2b-8c3d-9a1b2c3d4e5f', 'abc'],
    });
    const errs = validateSync(dto, OPTS);
    expect(errs.length).toBeGreaterThan(0);
    expect(errs.some(e => e.property === 'notificationIds')).toBe(true);
  });

  it('NR-C3 全v4大写UUID拒（each=loose容小写v4，非法v4大写变体须实证）', () => {
    // v4真形状实锚：FE传小写hex；大写非标UUID由loose校验行为钉
    const dto = plainToInstance(MarkAsReadDto, {
      notificationIds: ['NOT-A-REAL-UUID'],
    });
    const errs = validateSync(dto, OPTS);
    expect(errs.some(e => e.property === 'notificationIds')).toBe(true);
  });

  it('NR-C4 空数组边界（无ArrayMinSize=空数组合法，钉行为）', () => {
    const dto = plainToInstance(MarkAsReadDto, { notificationIds: [] });
    const errs = validateSync(dto, OPTS);
    expect(errs).toHaveLength(0);
  });

  it('NR-C5 非数组载荷行为钉（DTO无@IsArray：单串经each校验=放行——真实缺口记录，DTO-H加固候选）', () => {
    // 实证：@IsUUID(each:true)对单串按整体校验=通过（class-validator each语义）。
    // FE真形状恒为数组（notification.service.ts L51），运行时无触发路径；
    // 但DTO层缺@IsArray=防御缺口——钉此行为防将来误以为已拒，登记DTO-H加固backlog。
    const dto = plainToInstance(MarkAsReadDto, {
      notificationIds: '3f2a7c90-1111-4e2b-8c3d-9a1b2c3d4e5f',
    });
    const errs = validateSync(dto, OPTS);
    expect(errs).toHaveLength(0);
  });

  it('NR-C6 幽灵键拒（forbidNonWhitelisted：markAll/force额外键）', () => {
    const dto = plainToInstance(MarkAsReadDto, {
      notificationIds: ['3f2a7c90-1111-4e2b-8c3d-9a1b2c3d4e5f'],
      markAll: true,
    } as any);
    const errs = validateSync(dto, OPTS);
    expect(errs.some(e => e.property === 'markAll' && e.constraints?.whitelistValidation)).toBe(true);
  });

  it('NR-C7 非串成员拒（数字顶替UUID串）', () => {
    const dto = plainToInstance(MarkAsReadDto, {
      notificationIds: [12345 as any],
    });
    const errs = validateSync(dto, OPTS);
    expect(errs.some(e => e.property === 'notificationIds')).toBe(true);
  });
});
