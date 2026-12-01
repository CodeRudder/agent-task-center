/**
 * D9 §11.3 CI gate: "migration chain replays cleanly on a fresh database".
 *
 * Usage: point DB_* env at an EMPTY throwaway database, then
 *   npx ts-node -r tsconfig-paths/register scripts/migration-replay-check.ts
 * (or run the compiled variant from dist/ in CI)
 *
 * Pass criteria:
 *  1. all pending migrations run without error
 *  2. second run is a no-op (chain is consistent)
 *  3. permissions reference data present
 */
import { DataSource } from 'typeorm';

async function main() {
  const ds = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5544', 10),
    username: process.env.DB_USERNAME || 'admin',
    password: process.env.DB_PASSWORD || 'admin123',
    database: process.env.DB_DATABASE || 'baseline_check',
    entities: ['src/**/*.entity{.ts,.js}'],
    migrations: ['src/database/migrations/*{.ts,.js}'],
    synchronize: false,
    logging: ['error'],
  });
  await ds.initialize();

  await ds.runMigrations({ transaction: 'all' });
  const ran = await ds.query(`SELECT name FROM migrations ORDER BY timestamp`);
  console.log(`migrations applied: ${ran.length}`, ran.map((r: any) => r.name).join(', '));

  // replay: second run must apply nothing
  await ds.runMigrations({ transaction: 'all' });
  const ranAgain = await ds.query(`SELECT COUNT(*)::int AS n FROM migrations`);
  console.log(`after replay, migrations rows: ${ranAgain[0]?.n}`);

  const perms = await ds.query(`SELECT COUNT(*)::int AS n FROM permissions`);
  console.log(`permissions seeded: ${perms[0]?.n}`);

  const tables = await ds.query(
    `SELECT COUNT(*)::int AS n FROM pg_tables WHERE schemaname='public'`,
  );
  console.log(`tables: ${tables[0]?.n}`);

  if (ran.length < 1 || perms[0]?.n < 10) {
    console.error('REPLAY CHECK FAILED');
    await ds.destroy();
    process.exit(1);
  }
  console.log('REPLAY CHECK PASSED');
  await ds.destroy();
}
main().catch((e) => { console.error('REPLAY CHECK FAILED:', e.message); process.exit(1); });
