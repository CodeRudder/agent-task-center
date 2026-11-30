#!/usr/bin/env bash
# Hygiene guard (Architect裁定, v1.1.2): 拒收 backup/junk 模式跟踪文件
# 根因: dev2重构现场遗留双副本task.service(.ts|.js) → P1校验刀落孤儿副本(QA容器考古2026-11-30)
set -e
# 全仓扫描根 (Ops实证: docker/目录漏网) — git -C 仓库根执行
REPO_ROOT=$(git rev-parse --show-toplevel)
HITS=$(git -C "$REPO_ROOT" ls-files | grep -E '\.(bak|backup[0-9]*|broken|fixed|tmp)(\.|$)' || true)
if [ -n "$HITS" ]; then
  echo "✗ hygiene guard: backup/junk files tracked in git:" >&2
  echo "$HITS" >&2
  echo "  修复: git rm <file> … (勿留双副本养蛊; 重构迁移必须删旧位)" >&2
  exit 1
fi
echo "✓ hygiene guard: no backup/junk tracked files"
