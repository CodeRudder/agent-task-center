import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * TD-007: task_templates camel孤岛归一 (Sprint 2, 2026-11-30)
 *
 * 该表由005 legacy建成camel列, 1712-1714未纳入scope(当时裁定自洽对=v1.1.0零炸弹
 * 不动). Sprint 2按PM令清偿: 7列引号RENAME→snake, 实体侧同步加显式name映射
 * (1713/1714同工艺: DO块双守卫+引号源标识符; down()=no-op守归一家族则).
 * 索引无camel依赖(全在snake列上), FK无引用, 净改名零数据接触.
 */
export class V5TaskTemplatesSnakeUnification1716000000000 implements MigrationInterface {
  name = 'V5TaskTemplatesSnakeUnification1716000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const renames: Array<[string, string]> = [
      ['defaultPriority', 'default_priority'],
      ['defaultTitle', 'default_title'],
      ['defaultDescription', 'default_description'],
      ['defaultMetadata', 'default_metadata'],
      ['estimatedMinutes', 'estimated_minutes'],
      ['usageCount', 'usage_count'],
      ['isActive', 'is_active'],
    ];
    for (const [from, to] of renames) {
      await queryRunner.query(`
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name='task_templates' AND column_name='${from}'
          ) AND NOT EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name='task_templates' AND column_name='${to}'
          ) THEN
            ALTER TABLE task_templates RENAME COLUMN "${from}" TO ${to};
          END IF;
        END $$;
      `);
    }
  }

  /** 归一家族: 终态=snake_case, down()不复活camel列 (1713同则) */
  public async down(): Promise<void> {
    // no-op
  }
}
