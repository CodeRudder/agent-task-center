import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * V5 Tasks Residual Unification (fail=stop #6/#7 产物)
 *
 * 1713后tasks仍残留: parentId/templateId(camel) + started_at/completed_at缺失
 * + status枚举缺终态值'blocked'。本迁移一次补齐, 工艺同1712/1713:
 * 引号RENAME源 + DO守卫 + 实体同文(terminal truth)。
 */
export class V5TasksResidualUnification1714000000000 implements MigrationInterface {
  name = 'V5TasksResidualUnification1714000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1) camel残留改名(实体: parent_id L114 / template_id L134)
    const renames: Array<[string, string]> = [
      ['parentId', 'parent_id'],
      ['templateId', 'template_id'],
    ];
    for (const [from, to] of renames) {
      await queryRunner.query(`
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name='tasks' AND column_name='${from}'
          ) AND NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name='tasks' AND column_name='${to}'
          ) THEN
            ALTER TABLE tasks RENAME COLUMN "${from}" TO ${to};
          END IF;
        END $$;
      `);
    }

    // 2) 实体自供给列: started_at(L137, nullable) — 实体无completed_at, 统计块不引用
    await queryRunner.query(`
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS started_at timestamp NULL;
    `);

    // 3) 枚举parity: 终态 {todo,in_progress,review,done,blocked} — TEST缺'blocked'
    //    PG15: ADD VALUE ... IF NOT EXISTS 可在事务内执行(新增值本事务内不得使用, 本迁移后续语句未用及)
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
          WHERE t.typname='tasks_status_enum' AND e.enumlabel='blocked'
        ) THEN
          ALTER TYPE tasks_status_enum ADD VALUE 'blocked';
        END IF;
      END $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    void queryRunner; // 归一不可逆
  }
}
