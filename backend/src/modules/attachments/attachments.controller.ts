import {Controller, Delete, Get, Param, ParseUUIDPipe, Post, Res, UploadedFile, UseGuards, UseInterceptors, Request, BadRequestException,  } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { ApiTokenGuard } from '../auth/guards/api-token.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { AgentRateLimitGuard } from '../../common/guards/agent-rate-limit.guard';
import { AttachmentsService } from './attachments.service';

@Public()
@Controller('agent/tasks/:taskId/attachments')
@UseGuards(ApiTokenGuard, PermissionsGuard, AgentRateLimitGuard)
export class AttachmentsController {
  constructor(private readonly svc: AttachmentsService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 50 * 1024 * 1024 } }))
  async upload(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @UploadedFile() file: any,
    @Request() req,
  ) {
    if (!file?.buffer?.length) throw new BadRequestException('缺少文件字段file');
    const att = await this.svc.upload(taskId, req.user.id, file.originalname, file.mimetype, file.buffer);
    return { success: true, data: att, message: '附件上传成功' };
  }

  @Get()
  async list(@Param('taskId', ParseUUIDPipe) taskId: string, @Request() req) {
    const items = await this.svc.list(taskId, req.user.id);
    return { success: true, data: items };
  }

  @Get(':attachmentId')
  async download(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Request() req,
    @Res() res: Response,
  ) {
    const f = await this.svc.download(taskId, attachmentId, req.user.id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(f.filename)}"`);
    res.setHeader('X-Checksum-Sha256', f.checksumSha256);
    res.send(f.buffer);
  }
  @Delete(':attachmentId')
  async remove(
    @Param('taskId', ParseUUIDPipe) taskId: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
    @Request() req,
  ) {
    await this.svc.remove(taskId, attachmentId, req.user.id);
    return { success: true, message: '附件删除成功' };
  }

}
