import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * V5集成schema归一迁移 (ADR-003 checklist①, PM铁律17:26: schema只走迁移文件)
 *
 * 定位: 必须在远端迁移链(007-011 + src/migrations V5.4/5.6/5.7)全部应用之后执行。
 * 目标终态 = ADR-002 (Sprint 1已验收态):
 *   - agents表: api_token_hash/token_key_id/api_token_expires_at(均可空), 无明文api_token列
 *   - 无 idx_agents_api_token (远端1709846400000建在明文列上的索引, 中和其爆炸半径)
 *   - legacy漂移列清理(QA C类③并入, 禁止独立DDL)
 *
 * 幂等性: 全部DO块守卫, 可重复执行; Ops单文件模式适用。
 */
export class V5SchemaUnification1712000000000 implements MigrationInterface {
  name = 'V5SchemaUnification1712000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // 1) 中和远端1709846400000: 明文列+其索引(若远端链先建, 此处回收)
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'idx_agents_api_token') THEN
          DROP INDEX idx_agents_api_token;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name='agents' AND column_name='api_token') THEN
          ALTER TABLE agents DROP COLUMN api_token;
        END IF;
      END $$;
    `);

    // 2) 终态断言: ADR-002三列必须存在(缺则补齐, 均可空)
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_name='agents' AND column_name='api_token_hash') THEN
          ALTER TABLE agents ADD COLUMN api_token_hash VARCHAR(255);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_name='agents' AND column_name='token_key_id') THEN
          ALTER TABLE agents ADD COLUMN token_key_id VARCHAR(64);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_name='agents' AND column_name='api_token_expires_at') THEN
          ALTER TABLE agents ADD COLUMN api_token_expires_at TIMESTAMPTZ;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'UQ_agents_token_key_id') THEN
          CREATE UNIQUE INDEX IF NOT EXISTS UQ_agents_token_key_id ON agents (token_key_id);
        END IF;
      END $$;
    `);

    // 3) 唯一性硬约束(token_key_id全局唯一=撤销竞态防线, Sprint 1验收语义)
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UQ_agents_token_key_id') THEN
          -- 索引已建则跳过约束创建(两者留一即可表达唯一性)
          NULL;
        END IF;
      END $$;
    `);

    // 4) legacy漂移列清理(QA C类③): tasks可能残留的重复漂移列
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name='tasks' AND column_name='"creatorId"') THEN
          ALTER TABLE tasks DROP COLUMN "creatorId";
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name='tasks' AND column_name='creatorid') THEN
          ALTER TABLE tasks DROP COLUMN creatorid;
        END IF;
      END $$;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // 终态守卫迁移: 不可逆(明文列禁止复活=ADR-002无条件胜出)
    void queryRunner;
  }
}
