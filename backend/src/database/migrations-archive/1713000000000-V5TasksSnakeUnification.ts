import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * V5 Tasks Snake Unification (fail=stop #5 产物)
 *
 * 实测: TEST tasks表为混合方言 — camel列(createdAt/updatedAt/deletedAt/dueDate/
 * assigneeId/isBlocked/blockedReason)与snake列(parent_id/creator_id/metadata)并存。
 * 主线tasks实体全snake_case(同文铁律), 1712归一仅覆盖users/agents/comments,
 * 本迁移补齐最后一块: tasks原地变形(保数据, 禁drop-recreate)。
 *
 * 工艺(同1712):
 * - 全部DDL包column-existence DO守卫(information_schema存精确大小写)
 * - RENAME源标识符必须带双引号(PG裸标识符折叠小写陷阱, fail=stop #1教训)
 * - 索引/FK随列改名自动跟随(PG依赖跟踪), 无需处理
 * - 已登记库重放全空转; PROD全新库走bootstrap v3不经过此路径(守卫全跳过)
 */
export class V5TasksSnakeUnification1713000000000 implements MigrationInterface {
  name = 'V5TasksSnakeUnification1713000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const renames: Array<[string, string]> = [
      ['createdAt', 'created_at'],
      ['updatedAt', 'updated_at'],
      ['deletedAt', 'deleted_at'],
      ['dueDate', 'due_date'],
      ['assigneeId', 'assignee_id'],
      ['isBlocked', 'is_blocked'],
      ['blockedReason', 'blocked_reason'],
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
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 归一不可逆: 终态即snake_case, down不复活camel列(ADR-002同族约束)
    void queryRunner;
  }
}
