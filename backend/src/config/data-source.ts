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
  // 叠加合并(integration/v1011-window2-be, PM方案②: glob修+启动断言两者都要):
  // ①glob修(来自fix/coverage-batch1@d597bab, BUG-08善后): 兼容双布局——
  //   __dirname随TS源码(repo根/ts-node)或容器dist(/app/dist/src/config)解析，
  //   均指向同层的database/migrations；第二个glob兜底repo根直跑场景。
  //   修复容器内migration:run因旧glob('src/...')扫不到/app/dist/src下文件而空转(No migrations pending)。
  // ②__dirname锚定+v1.0.10.1启动断言(来自551a509, BUG-V1010-01): 见上方migrationsDir/existsSync。
  // ③npm10兼容修在Dockerfile(9cc9e76): npm ci --omit=dev --legacy-peer-deps, 已随本merge叠加。
  migrations: [join(migrationsDir, '*{.ts,.js}'), 'src/database/migrations/*{.ts,.js}'],
  synchronize: false,
});
