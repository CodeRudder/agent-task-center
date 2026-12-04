import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * v1.0.11批②: bin双态兼容契约锁（PM开工令2026-12-04 19:51; ops部署清单对齐）
 * 容器CLI标准调用: node node_modules/typeorm/cli.js migration:run -d dist/src/config/data-source.js
 * - dev态(ts-node+src)与dist态(node CLI+dist)脚本隔离, dist链禁含ts-node
 * - 禁静默no-op兜底: data-source启动断言（BUG-V1010-01根治件）必须在位
 */
const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8'));
const scripts = pkg.scripts;
const dataSourceTs = readFileSync(join(__dirname, '../../src/config/data-source.ts'), 'utf8');

describe('migration scripts dual-mode contract (v1.0.11批②)', () => {
  it('should_provide_dist_cli_script_matching_ops_checklist_invocation', () => {
    expect(scripts['typeorm:dist']).toBe('node node_modules/typeorm/cli.js');
    expect(scripts['migration:run:dist']).toBe(
      'npm run typeorm:dist -- migration:run -d dist/src/config/data-source.js',
    );
  });

  it('should_provide_dist_revert_twin_for_symmetric_rollback', () => {
    expect(scripts['migration:revert:dist']).toBe(
      'npm run typeorm:dist -- migration:revert -d dist/src/config/data-source.js',
    );
  });

  it('should_keep_ts_node_out_of_dist_chain', () => {
    for (const key of ['typeorm:dist', 'migration:run:dist', 'migration:revert:dist']) {
      expect(scripts[key]).toBeDefined();
      expect(scripts[key]).not.toContain('ts-node');
    }
  });

  it('should_keep_dev_chain_unchanged_ts_node_and_src_data_source', () => {
    expect(scripts['typeorm']).toContain('ts-node');
    expect(scripts['typeorm']).toContain('tsconfig-paths');
    expect(scripts['migration:run']).toBe('npm run typeorm -- migration:run -d src/config/data-source.ts');
    expect(scripts['migration:revert']).toBe('npm run typeorm -- migration:revert -d src/config/data-source.ts');
    expect(scripts['migration:generate']).toContain('src/config/data-source.ts');
  });

  it('should_keep_data_source_loud_fail_guard_against_silent_noop', () => {
    // BUG-V1010-01根治件锁: glob __dirname锚定 + 目录缺失/空即拒启
    expect(dataSourceTs).toContain("join(__dirname, '../database/migrations')");
    expect(dataSourceTs).toContain('migrations目录不存在');
    expect(dataSourceTs).toContain('migrations目录为空');
    expect(dataSourceTs).toContain('拒绝启动');
    expect(dataSourceTs).toMatch(/migrations:\s*\[join\(migrationsDir/);
  });
});
