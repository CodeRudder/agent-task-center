import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * V5 Sprint 2 P1: attachments表 (PRD §4.1.3 附件上传/下载/列表)
 * 幂等双起点；FK+CASCADE与entity同文定义(TD-001教训: 迁移≠entity第四雷预防)
 * 注意: tasks为软删除模型, CASCADE仅在物理删除时触发
 */
export class V5Attachments1711000000000 implements MigrationInterface {
  name = 'V5Attachments1711000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS attachments (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      task_id uuid NOT NULL,
      uploader_agent_id uuid NOT NULL,
      filename varchar(255) NOT NULL,
      mime_type varchar(100) NOT NULL,
      size_bytes bigint NOT NULL,
      storage_path varchar(500) NOT NULL,
      checksum_sha256 char(64) NOT NULL,
      created_at timestamptz DEFAULT now()
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_attachments_task_created ON attachments (task_id, created_at)`);
    await queryRunner.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fk_attachments_task') THEN
        ALTER TABLE attachments ADD CONSTRAINT fk_attachments_task
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE;
      END IF;
    END $$;`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS attachments`);
  }
}
