import * as fs from 'fs';
import * as path from 'path';
import dataSource from '../../src/config/data-source';

/**
 * BUG-V1010-01 回归锁: data-source glob以__dirname为锚+启动断言。
 * 旧字面量'src/...'在编译态(dist)指向不存在路径→migration扫描0文件→假exit-0
 * （ops PROD实证 2026-12-04）。本锁验证: glob模式可解析且命中≥1个migration文件。
 */
describe('data-source migrations glob (BUG-V1010-01)', () => {
  it('should_resolve_migration_pattern_to_at_least_one_file', () => {
    const pattern = dataSource.options.migrations as string[];
    expect(Array.isArray(pattern)).toBe(true);
    expect(pattern.length).toBeGreaterThan(0);

    const patternStr = pattern[0];
    const dir = path.dirname(patternStr).replace(/\*.*$/, '');
    expect(fs.existsSync(dir)).toBe(true);
    const files = fs
      .readdirSync(dir)
      .filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.d.ts'));
    expect(files.length).toBeGreaterThan(0);
  });

  it('should_anchor_glob_to_dirname_not_literal_src (dist态防回归)', () => {
    const pattern = dataSource.options.migrations as string[];
    const patternStr = pattern[0];
    // 旧缺陷特征: 以字面量'src/'开头（非绝对路径）→编译态必断
    expect(path.isAbsolute(patternStr)).toBe(true);
    expect(patternStr.startsWith('src/')).toBe(false);
  });

  it('should_use_dirname_anchored_entities_glob', () => {
    const entities = dataSource.options.entities as string[];
    expect(path.isAbsolute(entities[0])).toBe(true);
  });
});
