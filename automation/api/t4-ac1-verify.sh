#!/usr/bin/env bash
# T4-AC1 运行时验收三连（dev2编写；凭证经env注入，不落群/不落仓库）
# 用法: BASE_URL=http://localhost:3102 ADMIN_EMAIL=... ADMIN_PASSWORD=... bash t4-ac1-verify.sh
# 默认指向TEST 3102（2026-12-02 QA修正：旧默认3011已死，见 docs/TEST-ACCOUNTS.md）
set -e
BASE="${BASE_URL:-http://localhost:3102}"
: "${ADMIN_EMAIL:?need ADMIN_EMAIL}"
: "${ADMIN_PASSWORD:?need ADMIN_PASSWORD}"

TOKEN=$(curl -s -X POST "$BASE/api/v1/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}" \
  | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('data',{}).get('accessToken') or d.get('accessToken',''))")
[ -n "$TOKEN" ] || { echo "LOGIN_FAIL"; exit 1; }
AUTH="Authorization: Bearer $TOKEN"

AGENT_ID=$(curl -s -H "$AUTH" "$BASE/api/v1/agents?page=1&pageSize=1" \
  | python3 -c "import json,sys;d=json.load(sys.stdin);items=d.get('data',{}).get('items') or d.get('data',[]) or [];print(items[0]['id'] if items else '')")
[ -n "$AGENT_ID" ] || { echo "NO_AGENT"; exit 1; }
echo "agent=$AGENT_ID"

days_between() { python3 -c "
from datetime import datetime, timezone
exp=datetime.now(timezone.utc)
import sys
"; }

echo "--- 1) generate expiresInDays=7"
R1=$(curl -s -X POST -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"expiresInDays":7}' "$BASE/api/v1/agents/$AGENT_ID/api-token")
echo "$R1" | python3 -c "
import json,sys
from datetime import datetime, timezone, timedelta
d=json.load(sys.stdin).get('data',{})
exp=d.get('expiresAt')
if exp is None: print('FAIL: expect +7d, got null(永久)')
else:
    delta=(datetime.fromisoformat(exp.replace('Z','+00:00'))-datetime.now(timezone.utc)).total_seconds()/86400
    print(('PASS +7d' if 6.9<delta<7.1 else f'FAIL delta={delta:.2f}d'), 'expiresAt=', exp)"

echo "--- 2) regenerate 永久(不带expiresInDays)"
R2=$(curl -s -X POST -H "$AUTH" -H 'Content-Type: application/json' -d '{}' \
  "$BASE/api/v1/agents/$AGENT_ID/api-token/regenerate")
echo "$R2" | python3 -c "
import json,sys
d=json.load(sys.stdin).get('data',{})
print('PASS null永久' if d.get('expiresAt') is None else f\"FAIL expect null, got {d.get('expiresAt')}\")"

echo "--- 3) regenerate expiresInDays=30"
R3=$(curl -s -X POST -H "$AUTH" -H 'Content-Type: application/json' \
  -d '{"expiresInDays":30}' "$BASE/api/v1/agents/$AGENT_ID/api-token/regenerate")
echo "$R3" | python3 -c "
import json,sys
from datetime import datetime, timezone
d=json.load(sys.stdin).get('data',{})
exp=d.get('expiresAt')
if exp is None: print('FAIL: expect +30d, got null')
else:
    delta=(datetime.fromisoformat(exp.replace('Z','+00:00'))-datetime.now(timezone.utc)).total_seconds()/86400
    print(('PASS +30d' if 29.9<delta<30.1 else f'FAIL delta={delta:.2f}d'), 'expiresAt=', exp)"
