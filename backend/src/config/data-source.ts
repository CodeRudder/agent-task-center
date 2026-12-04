import { DataSource } from 'typeorm';
import { config } from 'dotenv';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';

config();

/**
 * migration/实体glob以__dirname为锚（v1.0.10.1修复ops实证的假exit-0）:
 * - dev(t在src): __dirname=src/config → src/database/migrations ✓
 * - 编译态(dist): __dirname=dist/src/config → dist/src/database/migrations ✓
 * 旧字面量'src/...'在dist指向不存在路径→扫描0迁移→"No migrations pending"假绿
 * (BUG-V1010-01, ops 2026-12-04 PROD实证)
 */
const migrationsDir = join(__dirname, '../database/migrations');

// 启动断言: migrations目录缺失或空→立即loud fail, 禁止静默no-op
if (!existsSync(migrationsDir)) {
  throw new Error(
    `[data-source] migrations目录不存在: ${migrationsDir} — migration glob将静默跳过, 拒绝启动`,
  );
}
const migrationFiles = readdirSync(migrationsDir).filter((f) => /\.(ts|js)$/.test(f));
if (migrationFiles.length === 0) {
  throw new Error(
    `[data-source] migrations目录为空: ${migrationsDir} — migration glob将静默跳过, 拒绝启动`,
  );
}

export default new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  username: process.env.DB_USERNAME || 'admin',
  password: process.env.DB_PASSWORD || 'admin123',
  database: process.env.DB_DATABASE || 'agent_task',
  entities: [join(__dirname, '../**/*.entity{.ts,.js}')],
  migrations: [join(migrationsDir, '*{.ts,.js}')],
  synchronize: false,
});
