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

    // 3.5) users表原地变形 (Architect归一规格: camelCase V4 -> V5.6 snake_case, 保数据禁drop-recreate)
    await queryRunner.query(`
      DO $$
      DECLARE r RECORD;
      BEGIN
        -- 列改名映射(存在才改)
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='name')
           AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='display_name') THEN
          ALTER TABLE users RENAME COLUMN name TO display_name;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='avatar')
           AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='avatar_url') THEN
          ALTER TABLE users RENAME COLUMN avatar TO avatar_url;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='isActive')
           AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='is_active') THEN
          ALTER TABLE users RENAME COLUMN "isActive" TO is_active;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='createdAt')
           AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='created_at') THEN
          ALTER TABLE users RENAME COLUMN "createdAt" TO created_at;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='updatedAt')
           AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='updated_at') THEN
          ALTER TABLE users RENAME COLUMN "updatedAt" TO updated_at;
        END IF;
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='deletedAt')
           AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='deleted_at') THEN
          ALTER TABLE users RENAME COLUMN "deletedAt" TO deleted_at;
        END IF;

        -- 双feishu列: feishuOpenId(旧)并入feishu_open_id(新, V5.6正名)后DROP旧列
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='feishuOpenId') THEN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='feishu_open_id') THEN
            ALTER TABLE users RENAME COLUMN "feishuOpenId" TO feishu_open_id;
          ELSE
            UPDATE users SET feishu_open_id = COALESCE(feishu_open_id, "feishuOpenId") WHERE feishu_open_id IS NULL AND "feishuOpenId" IS NOT NULL;
            ALTER TABLE users DROP COLUMN "feishuOpenId";
          END IF;
        END IF;

        -- V5.6新增列(全部可空/有默认, 存在即跳过)
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='username') THEN
          ALTER TABLE users ADD COLUMN username VARCHAR(100);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='phone') THEN
          ALTER TABLE users ADD COLUMN phone VARCHAR(50);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='department') THEN
          ALTER TABLE users ADD COLUMN department VARCHAR(100);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='position') THEN
          ALTER TABLE users ADD COLUMN position VARCHAR(100);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='bio') THEN
          ALTER TABLE users ADD COLUMN bio TEXT;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='preferences') THEN
          ALTER TABLE users ADD COLUMN preferences JSONB DEFAULT '{}';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='last_login_at') THEN
          ALTER TABLE users ADD COLUMN last_login_at TIMESTAMP;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='login_count') THEN
          ALTER TABLE users ADD COLUMN login_count INTEGER DEFAULT 0;
        END IF;

        -- username回填: email本地部分小写; 冲突追加数字后缀; 空保护
        FOR r IN
          SELECT id, email FROM users
          WHERE username IS NULL OR username = ''
        LOOP
          DECLARE
            base TEXT;
            candidate TEXT;
            i INTEGER := 0;
          BEGIN
            base := lower(split_part(r.email, '@', 1));
            IF base IS NULL OR base = '' THEN base := 'user'; END IF;
            candidate := base;
            WHILE EXISTS (SELECT 1 FROM users WHERE username = candidate AND id <> r.id) LOOP
              i := i + 1;
              candidate := base || i::TEXT;
            END LOOP;
            UPDATE users SET username = candidate WHERE id = r.id;
          END;
        END LOOP;

        -- username NOT NULL + 唯一 (索引名与008同文, 008重放自愈)
        IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='username') THEN
          EXECUTE 'ALTER TABLE users ALTER COLUMN username SET NOT NULL';
          EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username)';
        END IF;
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_users_email ON users (email)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_users_is_active ON users (is_active)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_users_deleted_at ON users (deleted_at)';
        EXECUTE 'CREATE INDEX IF NOT EXISTS idx_users_feishu_open_id ON users (feishu_open_id)';
      END $$;
    `);

    // 3.6) comments表ALTER补齐V5.7期望列型 (PM裁定V5.7=本体; 保数据)
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='comments' AND column_name='mentions') THEN
          ALTER TABLE comments ADD COLUMN mentions JSONB;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'IDX_COMMENTS_TASK_ID') THEN
          CREATE INDEX IDX_COMMENTS_TASK_ID ON comments (task_id);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'IDX_COMMENTS_AUTHOR_ID') THEN
          CREATE INDEX IDX_COMMENTS_AUTHOR_ID ON comments (author_id);
        END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'IDX_COMMENTS_CREATED_AT') THEN
          CREATE INDEX IDX_COMMENTS_CREATED_AT ON comments (created_at);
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
