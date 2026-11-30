import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { AttachmentsService } from '../../src/modules/attachments/attachments.service';
import { Repository } from 'typeorm';

describe('AttachmentsService (V5 Sprint 2 P1)', () => {
  const AGENT = 'aaaaaaaa-1111-4111-8111-111111111111';
  const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';
  const TASK = { id: 'task-1', assigneeId: AGENT };
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(16, 1)]);

  let svc: AttachmentsService;
  const attRepoFactory = {
    create: jest.fn((d) => d),
    save: jest.fn(async (d) => ({ id: 'att-1', ...d })),
    find: jest.fn(async () => [ { id: 'att-1' } ]),
    findOne: jest.fn(async () => ({ id: 'att-1', taskId: 'task-1', storagePath: 'task-1/x.png', filename: 'x.png', mimeType: 'image/png' })),
    createQueryBuilder: jest.fn(() => {
      const qb: any = { select: () => qb, where: () => qb, getRawOne: async () => ({ sum: '0' }) };
      return qb;
    }),
  };
  const taskRepo = { findOne: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const dir = join(process.cwd(), 'data', 'attachments', 'task-1');
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'x.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    taskRepo.findOne.mockResolvedValue(TASK);
    const { getRepositoryToken } = await import('@nestjs/typeorm');
    svc = new AttachmentsService(
      { create: attRepoFactory.create, save: attRepoFactory.save, find: attRepoFactory.find, findOne: attRepoFactory.findOne, createQueryBuilder: attRepoFactory.createQueryBuilder } as unknown as Repository<any>,
      taskRepo as unknown as Repository<any>,
    );
  });

  it('should_403_when_non_assignee_uploads', async () => {
    taskRepo.findOne.mockResolvedValue(TASK);
    await expect(svc.upload('task-1', OTHER, 'a.png', 'image/png', PNG)).rejects.toThrow(ForbiddenException);
  });

  it('should_404_when_task_missing', async () => {
    taskRepo.findOne.mockResolvedValue(null);
    await expect(svc.list('task-1', AGENT)).rejects.toThrow(NotFoundException);
  });

  it('should_accept_valid_png_with_magic', async () => {
    const r = await svc.upload('task-1', AGENT, 'shot.png', 'image/png', PNG);
    expect(r.checksumSha256).toHaveLength(64);
    expect(r.filename).toBe('shot.png');
  });

  it('should_reject_magic_mismatch', async () => {
    const fake = Buffer.from([0x00, 0x01, 0x02, 0x03, ...Buffer.alloc(8)]);
    await expect(svc.upload('task-1', AGENT, 'fake.png', 'image/png', fake)).rejects.toThrow(BadRequestException);
  });

  it('should_reject_unlisted_extension', async () => {
    await expect(svc.upload('task-1', AGENT, 'prog.exe', 'application/octet-stream', PNG)).rejects.toThrow(BadRequestException);
  });

  it('should_reject_oversize_50mb', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(50 * 1024 * 1024)]);
    await expect(svc.upload('task-1', AGENT, 'big.png', 'image/png', big)).rejects.toThrow(BadRequestException);
  });

  it('should_download_with_disposition_data', async () => {
    const f = await svc.download('task-1', 'att-1', AGENT);
    expect(f.buffer).toBeDefined();
    expect(f.filename).toBe('x.png');
  });

  afterAll(() => {
    rmSync(join(process.cwd(), 'data', 'attachments', 'task-1'), { recursive: true, force: true });
  });
});
