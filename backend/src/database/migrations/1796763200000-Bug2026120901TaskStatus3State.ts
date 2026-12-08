import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * BUG-2026-12-09-01 (P1, QA V62-BPOOL验收E项 2026-12-09): BE状态机仍为V4五态，
 * 已批准的V4→V5三态枚举迁移未落地（根因：代码迁移缺失，非镜像陈旧——repo HEAD
 * 即五态，dev1定位确认 2026-12-09 04:55）。
 *
 * 依据：V5.0-UI-spec L26状态机终版（PM 2026-11-30 16:14永久关闭：todo/in_progress/completed）
 * + L147 V4枚举映射（Architect方案已批准：done→completed重命名、review→删除）。
 *
 * 映射方案（存量数据处置，PM批准后执行）：
 *   - done→completed：重命名，spec L147已批准（TEST 12行，PROD 0行）
 *   - review→in_progress（方案A，PM批准）：未确认完成的活退回进行中，
 *     经新直转口径重走completed（TEST 7行）
 *   - blocked：backlog未启用，TEST/PROD均0行，值直接废弃
 *   - task_status_histories 共用 tasks_status_enum 类型：old/new_status 同步映射
 *     （审计链保留流转形态，值按重命名/方案A口径归一）
 *
 * 工艺说明：PG 不支持 ALTER TYPE REMOVE VALUE 的跨列安全操作，
 * 采用 CREATE TYPE v5 → ALTER COLUMN ... USING CASE映射（一步完成换列+改值，
 * 避免旧enum写不进'completed'的事务坑）→ DROP旧type → RENAME。
 * 单迁移单事务原子完成；CASE的ELSE分支透传todo/in_progress，
 * 若出现'blocked'存量行会在转换时显式报错（预期0行，fail-loud安全网）。
 *
 * 补丁记录（2026-12-09 05:13，ops重建实测PG 42804）：tasks.status带旧枚举DEFAULT
 * （'todo'::tasks_status_enum）阻断ALTER TYPE自动cast——补两步：ALTER前DROP DEFAULT、
 * RENAME后SET DEFAULT（task_status_histories两列无默认，ops已核实不涉）。
 *
 * 补丁round2（2026-12-09 05:27，ops重建实测"cannot alter type of a column used by a
 * view or rule"）：物化视图task_stats_view（V3.0.0 archive迁移遗留）依赖tasks.status，
 * 定义硬编码V4字面量（done/review/blocked FILTER）——依赖探测实证：live代码零引用
 * （statistics走应用层聚合），TEST/PROD两库均仅此一个tasks依赖视图，枚举类型列仅
 * tasks.status+histories.old/new_status三处、tasks无rules。处置：迁移内直接
 * DROP MATERIALIZED VIEW IF EXISTS（2索引随之自动删除），statistics口径由
 * statistics.service.ts应用层承担（本commit e7828d0已三态化）。
 *
 * ⚠️ 含migration需执行：部署单必须包含 migration:run 步骤（BUG-08教训，
 * b27acee glob加固已含于v5.3-p4+镜像；宿主ts-node直跑会双glob重复解析，
 * migration:run须在容器dist布局执行）。
 */
export class Bug2026120901TaskStatus3State1796763200000 implements MigrationInterface {
  name = 'Bug2026120901TaskStatus3State1796763200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 0) 清除依赖对象：物化视图task_stats_view硬编码V4状态字面量且live代码零引用
    //    （依赖探测05:27：tasks仅此一个依赖视图；不先DROP则ALTER TYPE报
    //    "cannot alter type of a column used by a view or rule"），2索引随删
    await queryRunner.query(`DROP MATERIALIZED VIEW IF EXISTS task_stats_view`);

    // 0.1) 残余依赖探测（PM裁决05:27）：DROP后确认tasks再无视图/物化视图依赖，
    //      有残余则fail-loud并点名对象，避免ALTER TYPE opaque报错round3
    const residual: Array<{ relname: string; relkind: string }> = await queryRunner.query(`
      SELECT DISTINCT c.relname, c.relkind
      FROM pg_depend d
      JOIN pg_rewrite r ON d.objid = r.oid
      JOIN pg_class c ON c.oid = r.ev_class
      WHERE d.refobjid = 'tasks'::regclass
        AND c.relkind IN ('v', 'm')
    `);
    if (residual.length > 0) {
      throw new Error(
        `BUG-2026-12-09-01: residual view dependencies on tasks block ALTER TYPE: ` +
          residual.map((r) => `${r.relname}(${r.relkind})`).join(', ') +
          ` — 处置后再重跑迁移`,
      );
    }

    // 1) 新三态类型
    await queryRunner.query(
      `CREATE TYPE tasks_status_enum_v5 AS ENUM ('todo', 'in_progress', 'completed')`,
    );

    // 2) tasks.status: 先卸DEFAULT（旧枚举默认'todo'::tasks_status_enum阻断ALTER TYPE自动cast，
    //    PG 42804——ops 05:11重建实测），再CASE映射+换列一步完成
    await queryRunner.query(`ALTER TABLE tasks ALTER COLUMN status DROP DEFAULT`);
    await queryRunner.query(`
      ALTER TABLE tasks ALTER COLUMN status TYPE tasks_status_enum_v5
      USING (CASE status::text
        WHEN 'done' THEN 'completed'
        WHEN 'review' THEN 'in_progress'
        ELSE status::text
      END)::tasks_status_enum_v5
    `);

    // 3) 审计表共用旧type，同步映射（流转形态保留）
    await queryRunner.query(`
      ALTER TABLE task_status_histories ALTER COLUMN old_status TYPE tasks_status_enum_v5
      USING (CASE old_status::text
        WHEN 'done' THEN 'completed'
        WHEN 'review' THEN 'in_progress'
        ELSE old_status::text
      END)::tasks_status_enum_v5
    `);
    await queryRunner.query(`
      ALTER TABLE task_status_histories ALTER COLUMN new_status TYPE tasks_status_enum_v5
      USING (CASE new_status::text
        WHEN 'done' THEN 'completed'
        WHEN 'review' THEN 'in_progress'
        ELSE new_status::text
      END)::tasks_status_enum_v5
    `);

    // 4) 换正名
    await queryRunner.query(`DROP TYPE tasks_status_enum`);
    await queryRunner.query(`ALTER TYPE tasks_status_enum_v5 RENAME TO tasks_status_enum`);

    // 5) 复位DEFAULT（type已换正名，entity default: TaskStatus.TODO契约保持）
    await queryRunner.query(
      `ALTER TABLE tasks ALTER COLUMN status SET DEFAULT 'todo'::tasks_status_enum`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // 回滚（best-effort）：completed→done 重命名回退；review语义行无法从
    // in_progress中区分还原，统一回in_progress；blocked不可恢复（backlog零数据）。
    await queryRunner.query(
      `CREATE TYPE tasks_status_enum_v4 AS ENUM ('todo', 'in_progress', 'review', 'done', 'blocked')`,
    );
    await queryRunner.query(`
      ALTER TABLE tasks ALTER COLUMN status TYPE tasks_status_enum_v4
      USING (CASE status::text
        WHEN 'completed' THEN 'done'
        ELSE status::text
      END)::tasks_status_enum_v4
    `);
    await queryRunner.query(`
      ALTER TABLE task_status_histories ALTER COLUMN old_status TYPE tasks_status_enum_v4
      USING (CASE old_status::text
        WHEN 'completed' THEN 'done'
        ELSE old_status::text
      END)::tasks_status_enum_v4
    `);
    await queryRunner.query(`
      ALTER TABLE task_status_histories ALTER COLUMN new_status TYPE tasks_status_enum_v4
      USING (CASE new_status::text
        WHEN 'completed' THEN 'done'
        ELSE new_status::text
      END)::tasks_status_enum_v4
    `);
    await queryRunner.query(`DROP TYPE tasks_status_enum_v5`);
    await queryRunner.query(`ALTER TYPE tasks_status_enum_v4 RENAME TO tasks_status_enum`);

    // best-effort重建V4版物化视图（PM裁决05:27: 保回滚保真，定义=V3.0.0 archive原件；
    // 须在类型换回V4后执行——V4字面量依赖旧枚举）。注意：up()中completed行在down()
    // 已映射回'done'，视图统计口径与迁移前一致
    await queryRunner.query(`
      CREATE MATERIALIZED VIEW IF NOT EXISTS task_stats_view AS
      SELECT
        DATE(created_at) as date,
        COUNT(*) as total_tasks,
        COUNT(*) FILTER (WHERE status = 'todo') as pending_tasks,
        COUNT(*) FILTER (WHERE status = 'in_progress') as in_progress_tasks,
        COUNT(*) FILTER (WHERE status = 'done') as completed_tasks,
        COUNT(*) FILTER (WHERE status IN ('review','done')) as accepted_tasks,
        COUNT(*) FILTER (WHERE status = 'blocked') as rejected_tasks,
        COUNT(*) FILTER (
          WHERE status NOT IN ('done', 'blocked')
            AND due_date < NOW()
        ) as overdue_tasks,
        COUNT(*) FILTER (WHERE priority = 'low') as low_priority_tasks,
        COUNT(*) FILTER (WHERE priority = 'medium') as medium_priority_tasks,
        COUNT(*) FILTER (WHERE priority = 'high') as high_priority_tasks,
        COUNT(*) FILTER (WHERE priority = 'urgent') as urgent_priority_tasks,
        ROUND(
          COUNT(*) FILTER (WHERE status = 'done')::DECIMAL /
          NULLIF(COUNT(*), 0) * 100,
          2
        ) as completion_rate
      FROM tasks
      WHERE deleted_at IS NULL
        AND parent_id IS NULL
      GROUP BY DATE(created_at)
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_task_stats_view_date ON task_stats_view(date)`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS idx_task_stats_view_date_desc ON task_stats_view(date DESC)`,
    );
  }
}
