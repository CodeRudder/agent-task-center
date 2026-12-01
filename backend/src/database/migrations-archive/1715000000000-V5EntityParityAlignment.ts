import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * V5 Entity-Parity Alignment (L1 P0簇修复, 2026-11-30)
 *
 * 根因(QA L1实测): Phase2B守卫按"表存在"跳过未校验列parity; ④切theirs换了
 * 实体但schema侧theirs形从未落地 → 实体↔DB列级错位(第5次同型家族的DB侧残部)。
 * 本迁移=实体为正本的列级对齐, 1713/1714同工艺(DO块守卫+引号源标识符)。
 *
 * 范围(全实体扫描+DB列dump交叉验证, projects/project_members=已对齐NO-OP):
 *  1. tasks:    +blocked_at(实体L140), "blocked_reason"→block_reason(实体L143),
 *               -is_blocked(孤儿列, 全仓零代码引用, 仅task.service注释提及)
 *  2. comments: +deleted_at(实体@DeleteDateColumn, 软删路径)
 *  3. notifications: theirs实体=正本(V5.7平面裁定) —
 *               +recipient_id/sender_id/related_task_id/related_comment_id/
 *                is_read/read_at/updated_at/deleted_at;
 *               -agent_id(含FK)/read/data(旧agent形孤儿, theirs service零引用)
 *  4. type列保持varchar(50): PG枚举类型运行时非必需(sync关闭, 值为纯字符串),
 *     实体enumName仅元数据 — 不建notifications_type_enum(避免无谓USING迁移)
 */
export class V5EntityParityAlignment1715000000000 implements MigrationInterface {
  name = 'V5EntityParityAlignment1715000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // ---- 1. tasks ----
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
    await queryRunner.query(`
      ALTER TABLE tasks DROP COLUMN IF EXISTS is_blocked;
    `);

    // ---- 2. comments ----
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

    // ---- 3. notifications (theirs user-shape) ----
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='recipient_id') THEN
          ALTER TABLE notifications ADD COLUMN recipient_id character varying NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='sender_id') THEN
          ALTER TABLE notifications ADD COLUMN sender_id character varying NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='related_task_id') THEN
          ALTER TABLE notifications ADD COLUMN related_task_id character varying NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='related_comment_id') THEN
          ALTER TABLE notifications ADD COLUMN related_comment_id character varying NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='is_read') THEN
          ALTER TABLE notifications ADD COLUMN is_read boolean NOT NULL DEFAULT false;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='read_at') THEN
          ALTER TABLE notifications ADD COLUMN read_at timestamp NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='updated_at') THEN
          ALTER TABLE notifications ADD COLUMN updated_at timestamp NULL;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='notifications' AND column_name='deleted_at') THEN
          ALTER TABLE notifications ADD COLUMN deleted_at timestamp NULL;
        END IF;
      END $$;
    `);
    // 旧agent形孤儿列清除(先FK后索引后列, 幂等)
    await queryRunner.query(`
      ALTER TABLE notifications DROP CONSTRAINT IF EXISTS fk_notifications_agent_id;
    `);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_notifications_agent_id_read;`);
    await queryRunner.query(`DROP INDEX IF EXISTS idx_notifications_agent_id_created_at;`);
    await queryRunner.query(`ALTER TABLE notifications DROP COLUMN IF EXISTS agent_id;`);
    await queryRunner.query(`ALTER TABLE notifications DROP COLUMN IF EXISTS read;`);
    await queryRunner.query(`ALTER TABLE notifications DROP COLUMN IF EXISTS data;`);
  }

  /** 归一家族: 终态=实体正本, down()不复活旧形 (1713同则) */
  public async down(queryRunner: QueryRunner): Promise<void> {
    // no-op
  }
}
