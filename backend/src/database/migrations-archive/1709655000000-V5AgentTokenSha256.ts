import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';

async function hasIndexByName(queryRunner: QueryRunner, indexName: string): Promise<boolean> {
  const rows: Array<{ index_name: string }> = await queryRunner.query(
    `SELECT indexname AS index_name FROM pg_indexes WHERE indexname = $1`,
    [indexName],
  );
  return rows.length > 0;
}

/**
 * V5 Sprint 1 (ADR-002): API Token 安全升级
 * - 删除明文 api_token 列及其索引（安全要求：明文Token不入库，仅创建时展示一次）
 * - 新增 token_key_id（8字符keyId，唯一索引，用于展示与溯源）
 * - api_token_hash 保留唯一索引（列内容改为 SHA-256 哈希）
 *
 * 注意：存量 bcrypt 哈希与新 SHA-256 校验不兼容，本迁移清空存量哈希，Agent需重新生成Token。
 */
export class V5AgentTokenSha256 implements MigrationInterface {
  name = 'V5AgentTokenSha2561709655000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. 删除明文token索引与列
    const hasPlainIndex = await hasIndexByName(queryRunner, 'IDX_agents_api_token');
    if (hasPlainIndex) {
      await queryRunner.dropIndex('agents', 'IDX_agents_api_token');
    }
    const hasPlainToken = await queryRunner.hasColumn('agents', 'api_token');
    if (hasPlainToken) {
      await queryRunner.dropColumn('agents', 'api_token');
    }

    // 2. 新增 token_key_id（唯一索引）
    const hasKeyId = await queryRunner.hasColumn('agents', 'token_key_id');
    if (!hasKeyId) {
      await queryRunner.addColumn(
        'agents',
        new TableColumn({
          name: 'token_key_id',
          type: 'varchar',
          length: '16',
          isNullable: true,
        }),
      );
      await queryRunner.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_agents_token_key_id" ON "agents" ("token_key_id")`,
      );
    }

    // 3. 清空存量bcrypt哈希（与新SHA-256校验不兼容，置空强制重新生成）
    await queryRunner.query(
      `UPDATE "agents" SET "api_token_hash" = NULL WHERE "api_token_hash" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasKeyIdIndex = await hasIndexByName(queryRunner, 'IDX_agents_token_key_id');
    if (hasKeyIdIndex) {
      await queryRunner.dropIndex('agents', 'IDX_agents_token_key_id');
    }
    const hasKeyId = await queryRunner.hasColumn('agents', 'token_key_id');
    if (hasKeyId) {
      await queryRunner.dropColumn('agents', 'token_key_id');
    }
    const hasPlainToken = await queryRunner.hasColumn('agents', 'api_token');
    if (!hasPlainToken) {
      await queryRunner.addColumn(
        'agents',
        new TableColumn({
          name: 'api_token',
          type: 'varchar',
          length: '255',
          isNullable: true,
        }),
      );
      await queryRunner.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_agents_api_token" ON "agents" ("api_token")`,
      );
    }
  }
}
