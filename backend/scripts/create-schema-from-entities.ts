/**
 * D9 baseline utility: create schema from entities (synchronize) on a THROWAWAY DB.
 * Never run against dev/test/prod. Env: DB_HOST/DB_PORT/DB_DATABASE.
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
    synchronize: true, // throwaway DB only
    logging: ['error'],
  });
  await ds.initialize();
  const tables = await ds.query(
    `SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`,
  );
  console.log(`tables created: ${tables.length}`);
  console.log(tables.map((t: any) => t.tablename).join(', '));
  await ds.destroy();
}
main().catch((e) => { console.error(e); process.exit(1); });
