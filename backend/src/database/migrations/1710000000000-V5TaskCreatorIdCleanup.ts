import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * V5 BUG-V5-03: tasks.creator_id 补列 + 漂移列清理
 * 双起点幂等：TEST(存在漂移列creatorId/creatorid)与PROD(三列均不存在)均可安全执行
 * 注: 当前仓库 migration:run 被005号存量漂移卡死, 本文件用于PROD runbook与未来修通后的记录
 */
export class V5TaskCreatorIdCleanup1710000000000 implements MigrationInterface {
  name = 'V5TaskCreatorIdCleanup1710000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // 1. 补 creator_id (若缺)
    await queryRunner.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name='tasks' AND column_name='creator_id') THEN
        ALTER TABLE tasks ADD COLUMN creator_id uuid;
      END IF;
    END $$;`);

    // 2. 漂移列数据搬迁 (camelCase遗留, 有数据先搬再删)
    await queryRunner.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='tasks' AND column_name='creatorId') THEN
        UPDATE tasks SET creator_id = "creatorId" WHERE "creatorId" IS NOT NULL AND creator_id IS NULL;
        ALTER TABLE tasks DROP COLUMN "creatorId";
      END IF;
    END $$;`);
    await queryRunner.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name='tasks' AND column_name='creatorid') THEN
        UPDATE tasks SET creator_id = "creatorid" WHERE "creatorid" IS NOT NULL AND creator_id IS NULL;
        ALTER TABLE tasks DROP COLUMN "creatorid";
      END IF;
    END $$;`);

    // 3. TD-001: 删除tasks.assigneeId→users FK (V5 assignee可为Agent UUID,
    //    users表无此id, FK致agent-plane创建500=BUG-V5-04; 完整性由服务层保证)
    await queryRunner.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='FK_9a16d2c86252529f622fa53f1e3') THEN
        ALTER TABLE tasks DROP CONSTRAINT FK_9a16d2c86252529f622fa53f1e3;
      END IF;
      IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname='tasks_creator_id_fkey') THEN
        ALTER TABLE tasks DROP CONSTRAINT tasks_creator_id_fkey;
      END IF;
    END $$;`);

    // 4. agent-api访问日志表 (dev有TEST缺, 建表幂等)
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS api_access_logs (
      id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
      agent_id varchar(100) NOT NULL,
      endpoint varchar(255) NOT NULL,
      method varchar(10) NOT NULL,
      status_code integer NOT NULL,
      response_time_ms integer,
      ip_address varchar(50),
      user_agent varchar(255),
      created_at timestamp DEFAULT CURRENT_TIMESTAMP
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_api_logs_agent_created ON api_access_logs (agent_id, created_at)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_api_logs_endpoint_created ON api_access_logs (endpoint, created_at)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // down不恢复漂移列(它们是历史错误), 仅删本迁移新增物
    await queryRunner.query(`DROP INDEX IF EXISTS idx_api_logs_endpoint_created`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_api_logs_agent_created`);
    await queryRunner.query(`DROP TABLE IF EXISTS api_access_logs`);
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN IF EXISTS creator_id`);
  }
}
