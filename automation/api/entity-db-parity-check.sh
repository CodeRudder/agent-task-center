#!/bin/bash
# entity↔DB 列parity扫描 — L1固定关卡 v2（Architect裁定③，2026-11-30）
# v2修正：多类实体文件按@Entity分段归属（projects.entity.ts含Project+ProjectMember两类的误报教训）
# 用法: ./entity-db-parity-check.sh [backend_src_dir]
# 退出码: 0=全parity绿 1=存在缺口
SRC="${1:-.}"
cd "$SRC" || exit 2
python3 << 'PYEOF'
import re, os, subprocess, sys
def q(sql):
    r = subprocess.run(["docker","exec","agent-task-postgres-test","psql","-U","admin","-d","agent_task_test","-t","-A","-c",sql], capture_output=True, text=True)
    return set(l for l in r.stdout.strip().split('\n') if l)
entity_cols = {}
for root, dirs, files in os.walk('src'):
    for f in files:
        if f.endswith('.entity.ts'):
            src = open(os.path.join(root, f)).read()
            # 按@Entity出现位置切段：每段=一个实体类，列归属该段表名
            parts = re.split(r"(?=@Entity\()", src)
            for part in parts:
                m = re.search(r"@Entity\(\s*['\"]([\w]+)['\"]", part)
                if not m: continue
                # 段内列：只取本段的name:映射
                entity_cols.setdefault(m.group(1), set()).update(
                    re.findall(r"name:\s*'([a-z_][a-z0-9_]*)'", part))
issues = []
for table, cols in sorted(entity_cols.items()):
    db = q(f"SELECT column_name FROM information_schema.columns WHERE table_name='{table}'")
    missing = cols - db
    if missing:
        issues.append((table, sorted(missing)))
if issues:
    print("PARITY FAIL — 实体期望但DB缺失：")
    for t, ms in issues:
        print(f"  {t}: {ms}")
    sys.exit(1)
print(f"PARITY PASS — {len(entity_cols)}表零缺口")
sys.exit(0)
PYEOF
