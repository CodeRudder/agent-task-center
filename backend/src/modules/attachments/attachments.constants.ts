import { join } from 'path';

/** 附件存储根 (TD-004清扫器与上传服务共用同一正本, 防双源漂移) */
export const STORAGE_ROOT =
  process.env.ATTACHMENT_STORAGE_ROOT || join(process.cwd(), 'data', 'attachments');

export const STORAGE_DIR_RE = /^[\w./-]+$/;
