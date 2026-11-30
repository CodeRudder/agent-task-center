import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentsModule } from '../agents/agents.module';
import { AuthModule } from '../auth/auth.module';
import { Task } from '../task/entities/task.entity';
import { Attachment } from './entities/attachment.entity';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { OrphanSweepService } from './orphan-sweep.service';
import { AdminAttachmentsController } from './admin-attachments.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Attachment, Task]), AuthModule, AgentsModule], // ApiTokenGuard需要ApiTokenService(auth/guards面的guard在此controller使用)
  controllers: [AttachmentsController, AdminAttachmentsController],
  providers: [AttachmentsService, OrphanSweepService],
  exports: [AttachmentsService],
})
export class AttachmentsModule {}
