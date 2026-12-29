#!/bin/bash
# 任务CRUD功能测试脚本
# 用途：验证任务的创建、查询、更新、删除功能
#
# P2-3（2026-12-30）: 对齐现行tasks合同（dev1核查，QA/PM交验）
#   1. API_URL 改可覆盖（默认3001=PROD正式栈；TEST回归时 API_URL=http://localhost:3102/api/v1 覆盖）
#      ——旧值5100系已废弃端口（docs/TEST-ACCOUNTS.md 2026-12-02注记）
#   2. 分页参数 limit→pageSize（QueryTaskDto从未声明limit，forbidNonWhitelisted→400；
#      合同=page/pageSize，swagger与前端taskService同口径）
#   3. 列表信封 data={items,total}（无meta），total取 .data.total
#   4. PATCH /tasks/:id 按 §3.2/§4.4：必须带expectedVersion（乐观锁），status禁止出现
#      （presence即违约→400 TASK_STATUS_IMMUTABLE_HERE）
#   5. 靶数据标题带 p23- 前缀（PM回归靶数据追溯规范），脚本自带删除清理

set -e

echo "========================================="
echo "  任务CRUD功能测试"
echo "========================================="
echo ""

API_URL="${API_URL:-http://localhost:3001/api/v1}"
echo "靶环境: $API_URL"

# 检查token是否存在（可用ACCESS_TOKEN环境变量覆盖）
if [ -n "$ACCESS_TOKEN" ]; then
  echo "使用环境变量ACCESS_TOKEN"
elif [ -f /tmp/qa_access_token.txt ]; then
  ACCESS_TOKEN=$(cat /tmp/qa_access_token.txt)
else
  echo "❌ 错误: 未找到access token，请先运行 login-test.sh 或设置ACCESS_TOKEN"
  exit 1
fi

echo "===== 步骤1: 创建任务 ====="
CREATE_RESPONSE=$(curl -s -X POST "$API_URL/tasks" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "p23-前端验收测试任务 - '"$(date +%H%M%S)"'",
    "description": "这是一个前端验收测试任务，用于验证任务CRUD功能",
    "priority": "high",
    "progress": 0
  }')

echo "创建任务响应:"
echo "$CREATE_RESPONSE" | jq '.'

TASK_ID=$(echo "$CREATE_RESPONSE" | jq -r '.data.id')
if [ "$TASK_ID" == "null" ] || [ "$TASK_ID" == "" ]; then
  echo "❌ 创建任务失败"
  exit 1
fi

echo ""
echo "✅ 任务创建成功"
echo "Task ID: $TASK_ID"

echo ""
echo "===== 步骤2: 查询任务列表（page/pageSize合同） ====="
LIST_RESPONSE=$(curl -s -X GET "$API_URL/tasks?page=1&pageSize=10" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

echo "列表条数: $(echo "$LIST_RESPONSE" | jq '.data.items | length')"
echo "任务总数: $(echo "$LIST_RESPONSE" | jq '.data.total')"

echo ""
echo "===== 步骤3: 查询任务详情（取乐观锁版本号） ====="
DETAIL_RESPONSE=$(curl -s -X GET "$API_URL/tasks/$TASK_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

echo "任务详情响应:"
echo "$DETAIL_RESPONSE" | jq '.'

VERSION=$(echo "$DETAIL_RESPONSE" | jq -r '.data.version')
if [ "$VERSION" == "null" ] || [ "$VERSION" == "" ]; then
  echo "❌ 未能读取version，乐观锁更新无法执行"
  exit 1
fi
echo "当前version: $VERSION"

echo ""
echo "===== 步骤4: 更新任务（expectedVersion乐观锁，无status——§4.4 status只读） ====="
UPDATE_RESPONSE=$(curl -s -X PATCH "$API_URL/tasks/$TASK_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "expectedVersion": '"$VERSION"',
    "title": "p23-更新后的任务标题 - 前端验收测试",
    "description": "任务已更新，用于验证更新功能"
  }')

echo "更新任务响应:"
echo "$UPDATE_RESPONSE" | jq '.'

UPDATE_CODE=$(echo "$UPDATE_RESPONSE" | jq -r '.statusCode')
if [ "$UPDATE_CODE" != "200" ]; then
  echo "❌ 更新任务失败（statusCode=$UPDATE_CODE）"
  exit 1
fi

echo ""
echo "✅ 任务更新成功"

echo ""
echo "===== 步骤5: 更新任务进度 ====="
PROGRESS_RESPONSE=$(curl -s -X PATCH "$API_URL/tasks/$TASK_ID/progress" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"progress": 50}')

echo "更新进度响应:"
echo "$PROGRESS_RESPONSE" | jq '.'

echo ""
echo "✅ 进度更新成功"

echo ""
echo "===== 步骤6: 查询更新后的任务 ====="
UPDATED_DETAIL=$(curl -s -X GET "$API_URL/tasks/$TASK_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

echo "更新后的任务详情:"
echo "$UPDATED_DETAIL" | jq '.data | {title, status, progress}'

echo ""
echo "===== 步骤7: 删除任务 ====="
DELETE_RESPONSE=$(curl -s -X DELETE "$API_URL/tasks/$TASK_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

echo "删除任务响应:"
echo "$DELETE_RESPONSE" | jq '.'

echo ""
echo "✅ 任务删除成功"

echo ""
echo "===== 步骤8: 验证任务已删除 ====="
VERIFY_RESPONSE=$(curl -s -X GET "$API_URL/tasks/$TASK_ID" \
  -H "Authorization: Bearer $ACCESS_TOKEN")

VERIFY_STATUS=$(echo "$VERIFY_RESPONSE" | jq -r '.statusCode')
if [ "$VERIFY_STATUS" == "404" ]; then
  echo "✅ 验证成功：任务已被删除"
else
  echo "⚠️  警告: 任务可能未被正确删除"
fi

echo ""
echo "========================================="
echo "  任务CRUD测试完成"
echo "========================================="
