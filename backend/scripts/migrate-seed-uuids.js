/**
 * seed账号UUID规范化迁移脚本（P3令，2026-12-27 PM发令）
 * ══════════════════════════════════════════════════════════════
 * 背景（QA验收报告 acc-p2-null-guard-batches-20261227.md 移交项②）:
 *   TEST库(5433/agent_task_test)存量seed账号使用非RFC 4122 v4格式UUID
 *   （a0000000/b0000000系：第3组0000非version位、第4组0000非variant位），
 *   被 @IsUUID('4') 拒绝（TD-2026-12-04-01曾为此放宽comment面校验）。
 *
 * 本脚本做确定性规范化（可重复执行·幂等）:
 *   a0000000-0000-0000-0000-000000000001 → a0000000-0000-4000-8000-000000000001
 *   b0000000-0000-0000-0000-000000000003 → b0000000-0000-4000-8000-000000000003
 *   （仅第3组置version=4、第4组置variant=8，前后段保持不变，映射稳定可预期）
 *
 * 范围: public schema 全部 uuid/varchar/text/char 列（排除 typeorm_migrations）
 * 安全性:
 *   - 单事务；SET session_replication_role = replica 临时旁路FK触发器
 *     （users/agents/tasks 间存在 ON UPDATE NO ACTION 外键，父子列需同步改写），
 *     事务结束恢复 DEFAULT
 *   - 仅命中旧模式行（正规v4 UUID 第3组≠0000 恒不匹配）→ 重跑零改动
 *   - 默认dry-run只报不改；--apply 才落库
 *   - 仅打TEST库，零触碰PROD(5432/5434)
 *
 * 用法: node scripts/migrate-seed-uuids.js [--apply]
 */
const { Client } = require('pg');

const APPLY = process.argv.includes('--apply');
const DB = {
  host: 'localhost',
  port: 5433,
  user: 'admin',
  password: 'admin123',
  database: 'agent_task_test',
};

const PATTERN = '^([ab]0000000)-0000-0000-0000-([0-9a-f]{12})$';
// 保留5组结构: 第3组置version=4、第4组置variant=8，2/5组原样保留
const REPL = '\\1-0000-4000-8000-\\2';

async function main() {
  const client = new Client(DB);
  await client.connect();
  console.log(`已连接 ${DB.host}:${DB.port}/${DB.database}（mode=${APPLY ? 'APPLY' : 'DRY-RUN'}）`);

  try {
    await client.query('BEGIN');
    // 旁路FK触发器：users/agents父子列同事务改写，避免NO ACTION外键拦截
    await client.query('SET session_replication_role = replica');

    // 1. 发现候选列（uuid/varchar/text/char，排除迁移账本表）
    const cols = await client.query(`
      SELECT table_name, column_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND data_type IN ('uuid', 'character varying', 'text', 'character')
        AND table_name NOT IN ('typeorm_migrations')
      ORDER BY table_name, column_name`);
    console.log(`候选列（uuid/varchar/text/char）: ${cols.rows.length} 列`);

    // 2. 逐列统计旧模式命中并改写
    const hitColumns = [];
    for (const { table_name, column_name, data_type } of cols.rows) {
      const colExpr = data_type === 'uuid' ? `${column_name}::text` : `${column_name}`;
      const cntRes = await client.query(
        `SELECT count(*)::int AS n FROM ${table_name} WHERE ${colExpr} ~ $1`,
        [PATTERN],
      );
      const n = cntRes.rows[0].n;
      if (n === 0) continue;
      hitColumns.push({ table: table_name, column: column_name, rows: n });
      console.log(`命中: ${table_name}.${column_name} → ${n} 行${APPLY ? '，改写中…' : '（dry-run不改）'}`);
      if (APPLY) {
        await client.query(
          `UPDATE ${table_name}
             SET ${column_name} = ${data_type === 'uuid' ? `regexp_replace(${colExpr}, $1, $2)::uuid` : `regexp_replace(${colExpr}, $1, $2)`}
           WHERE ${colExpr} ~ $1`,
          [PATTERN, REPL],
        );
      }
    }

    // 3. 验证
    let remaining = 0;
    for (const { table_name, column_name, data_type } of cols.rows) {
      const colExpr = data_type === 'uuid' ? `${column_name}::text` : `${column_name}`;
      const r = await client.query(
        `SELECT count(*)::int AS n FROM ${table_name} WHERE ${colExpr} ~ $1`,
        [PATTERN],
      );
      remaining += r.rows[0].n;
    }

    if (APPLY) {
      // 抽样验证映射后的canonical行在位
      const spot = await client.query(`
        SELECT
          (SELECT count(*)::int FROM users  WHERE id::text ~ '^a0000000-0000-4000-8000-[0-9a-f]{12}$') AS users_new,
          (SELECT count(*)::int FROM agents WHERE id::text ~ '^b0000000-0000-4000-8000-[0-9a-f]{12}$') AS agents_new`);
      console.log(`抽样验证: users规范化后=${spot.rows[0].users_new}，agents规范化后=${spot.rows[0].agents_new}`);
    }

    console.log(`命中列数=${hitColumns.length}，剩余未规范行=${remaining}`);
    if (APPLY && remaining !== 0) {
      throw new Error(`迁移后仍有 ${remaining} 行未规范化，回滚事务`);
    }
    await client.query('COMMIT');
    console.log(APPLY ? '✅ 迁移已提交' : '（dry-run完成，未落库；加 --apply 执行）');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ 迁移失败（已回滚）:', e.message);
    process.exitCode = 1;
  } finally {
    await client.query('SET session_replication_role = DEFAULT').catch(() => {});
    await client.end();
  }
}

main();
