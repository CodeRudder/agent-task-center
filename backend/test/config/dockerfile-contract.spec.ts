import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * Dockerfile构建契约锁（ops 2026-12-04 20:11插曲②, v1.0.12批）:
 * node:22-alpine(npm10)系无`--only=production`flag→构建直接失败;
 * 等价口径=`--omit=dev --legacy-peer-deps`(ops TEST实证7030b190)。
 * 另锁COPY dist设计锚（宿主CI预编译, 镜像不编译）。
 */
const dockerfile = readFileSync(join(__dirname, '../../Dockerfile'), 'utf8');

describe('Dockerfile build contract (npm10 compatibility)', () => {
  it('should_not_use_removed_only_production_flag', () => {
    expect(dockerfile).not.toContain('--only=production');
  });

  it('should_install_deps_with_omit_dev_equivalent_proven_by_ops', () => {
    expect(dockerfile).toContain('npm ci --omit=dev --legacy-peer-deps');
  });

  it('should_keep_copy_dist_design_anchor_without_in_image_build', () => {
    expect(dockerfile).toContain('COPY dist ./dist');
    expect(dockerfile).toContain('CMD ["node", "dist/src/main.js"]');
    expect(dockerfile).not.toMatch(/RUN npm run build/);
  });
});
