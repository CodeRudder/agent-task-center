import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * BUG-2026-12-09-01 P3（PM 06:00裁决）：completedAt完成时间缺口——
 * QA E项复验通过BE状态机三态收敛后，FE BUG-05 "completed灰字完成时间"
 * 无数据源（实体无completed_at列）。
 *
 * 1) 加列 tasks.completed_at timestamp NULL（类型口径对齐due_date）
 * 2) 存量回填best-effort：从审计表task_status_histories取new_status='completed'
 *    的MAX(changed_at)回填。实测（05:42迁移后）TEST库审计表无任何
 *    new_status='completed'行（12行原done系V3种子/旧链路直写，无审计流转）→
 *    本迁移实际回填0行=已知限制（PM预批口径：不可行则记P3下一批），仅覆盖
 *    本迁移落库后新产生的completed流转。
 * 3) 写点保证：task.service updateStatus/updateProgress已同步维护
 *    completedAt（不变量：completed_at非空 ⇔ status=completed，回填行除外）。
 *
 * ⚠️ 含migration需执行：部署单必须包含migration:run（容器dist布局，b27acee路径）。
 */
export class Bug2026120901P3TaskCompletedAt1796767800000 implements MigrationInterface {
  name = 'Bug2026120901P3TaskCompletedAt1796767800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_at timestamp NULL`,
    );

    // best-effort回填：审计表中有completed流转终点的，取最近一次时间
    await queryRunner.query(`
      UPDATE tasks t
      SET completed_at = h.completed_at
      FROM (
        SELECT task_id, MAX(changed_at) AS completed_at
        FROM task_status_histories
        WHERE new_status = 'completed'
        GROUP BY task_id
      ) h
      WHERE t.id = h.task_id AND t.completed_at IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE tasks DROP COLUMN IF EXISTS completed_at`);
  }
}
