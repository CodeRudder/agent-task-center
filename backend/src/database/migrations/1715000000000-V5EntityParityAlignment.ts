import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * V5 Entity-Parity Alignment (L1 P0簇修复, 2026-11-30)
 * 规格: docs/decisions/1715-spec.md (Architect 20:08) | 工艺: 1713/1714同款
 * (DO块守卫+源标识符双引号纪律+事务内fail=stop由migrunner保证)
 *
 * 范围(规格裁定+dev1实测交叉): tasks/comments/notifications 3表; projects无缺口。
 * 存量行数据映射无损: agent_id→recipient_id, read→is_read, data→related_task_id抽取。
 *
 * 与规格的两处偏差(实体同文铁律优先, 已报Architect ack):
 *  - blocked_at/deleted_at/updated_at/deleted_at 用 timestamp(非timestamptz):
 *    实体L140/L76/L69/L72 type:'timestamp' = without time zone
 *  - tasks.is_blocked DROP(规格未列): 实体无此属性, 全仓零代码引用(仅注释),
 *    1713误留的camel残留对映列, parity要求DB镜像实体
 */
export class V5EntityParityAlignment1715000000000 implements MigrationInterface {
  name = 'V5EntityParityAlignment1715000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ---- 1. tasks: +blocked_at, blocked_reason→block_reason, -is_blocked ----
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name='tasks' AND column_name='blocked_at'
        ) THEN
          ALTER TABLE tasks ADD COLUMN blocked_at timestamp NULL;
        END IF;
      END $$;
    `);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name='tasks' AND column_name='blocked_reason'
        ) AND NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name='tasks' AND column_name='block_reason'
        ) THEN
          ALTER TABLE tasks RENAME COLUMN "blocked_reason" TO block_reason;
        END IF;
      END $$;
    `);
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN IF EXISTS is_blocked;`);

    // ---- 2. comments: +deleted_at (软删路径) ----
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name='comments' AND column_name='deleted_at'
        ) THEN
          ALTER TABLE comments ADD COLUMN deleted_at timestamp NULL;
        END IF;
      END $$;
    `);

    // ---- 3. notifications: theirs user形=正本, 存量行无损映射 ----
    // 3a. CREATE TYPE (9值, 守卫式; PG15: ADD VALUE不与本事务后续混用→整型一步CREATE)
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
          WHERE t.typname='notifications_type_enum' AND n.nspname='public'
        ) THEN
          CREATE TYPE public.notifications_type_enum AS ENUM (
            'task_created','task_assigned','task_completed','task_updated',
            'system_message','agent_message','comment_added','comment_mention','comment_reply'
          );
        END IF;
      END $$;
    `);
    // 3b. 纯新增4列
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='sender_id') THEN
          ALTER TABLE notifications ADD COLUMN sender_id uuid NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='related_comment_id') THEN
          ALTER TABLE notifications ADD COLUMN related_comment_id uuid NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='updated_at') THEN
          ALTER TABLE notifications ADD COLUMN updated_at timestamp NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='deleted_at') THEN
          ALTER TABLE notifications ADD COLUMN deleted_at timestamp NULL;
        END IF;
      END $$;
    `);
    // 3c. data→related_task_id 无损抽取(规格: data->>'taskId', uuid形则落text列? 实体string→与agent_id同源, 用uuid直接存)
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='related_task_id') THEN
          ALTER TABLE notifications ADD COLUMN related_task_id uuid NULL;
        END IF;
      END $$;
    `);
    await queryRunner.query(`
      UPDATE notifications
      SET related_task_id = (data->>'taskId')::uuid
      WHERE data IS NOT NULL AND data->>'taskId' IS NOT NULL;
    `);
    // 3d. 无损RENAME×2 (FK/索引随rename自动跟随, 随后正名索引)
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='agent_id')
           AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='recipient_id') THEN
          ALTER TABLE notifications RENAME COLUMN "agent_id" TO recipient_id;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='read')
           AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='is_read') THEN
          ALTER TABLE notifications RENAME COLUMN "read" TO is_read;
        END IF;
      END $$;
    `);
    await queryRunner.query(`
      ALTER INDEX IF EXISTS idx_notifications_agent_id_read RENAME TO idx_notifications_recipient_id_read;
    `);
    await queryRunner.query(`
      ALTER INDEX IF EXISTS idx_notifications_agent_id_created_at RENAME TO idx_notifications_recipient_id_created_at;
    `);
    // 3e. type varchar→enum (9值内保留, 其余system_message兜底)
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name='notifications' AND column_name='type'
            AND udt_name='varchar'
        ) THEN
          UPDATE notifications
          SET type = 'system_message'
          WHERE type NOT IN (
            'task_created','task_assigned','task_completed','task_updated',
            'system_message','agent_message','comment_added','comment_mention','comment_reply'
          ) OR type IS NULL;
          ALTER TABLE notifications
            ALTER COLUMN type TYPE public.notifications_type_enum
            USING (type::text::public.notifications_type_enum);
        END IF;
      END $$;
    `);
    // 3f. DROP挥发列 (data已抽取, FK已随rename保留在recipient_id上)
    await queryRunner.query(`ALTER TABLE notifications DROP COLUMN IF EXISTS data;`);
  }

  /** 归一家族: 终态=实体正本, down()不复活旧形 (1713同则) */
  public async down(): Promise<void> {
    // no-op
  }
}
