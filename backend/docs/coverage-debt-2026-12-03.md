# 覆盖率债盘点报告（覆盖率债 Top10 + 工作量估算）

- 日期：2026-12-03 04:45
- 制作：@claw2-dev1（分析任务，PM 04:41令；零触码、零合main、零触环境）
- 基线：origin/main tip **267dd0f**（v1.2终锚）
- 实测：`npm run test:cov`（36 suites / 246 tests 全绿，23s）

## 一、总体覆盖（实测）

| 口径 | Lines | 说明 |
|------|-------|------|
| 原始（含dist/根脚本等杂物） | 21.85% (2299/10519) | 被dist 5790行稀释 |
| **src有效口径** | **24.2% (2299/9481)** | 真实债务水位 |

对照团队标准（整体≥70%，核心业务类≥80%）：**src口径缺口≈46pct，为系统性欠账**。历史台账"42.19%"口径已失效（旧库/旧测），本报告以267dd0f实测为准。

## 二、模块级覆盖图（src，按Lines升序）

| 模块 | Lines% | 行数 | 文件数 | 评级 |
|------|--------|------|--------|------|
| src/database（migrations/entities） | 0.4% | 471 | 33 | 重灾 |
| src/modules/realtime | 0% | 8 | 1 | 小件 |
| src/main.ts | 0% | 20 | 1 | 引导件（可豁免） |
| src/modules/statistics | 42.6% | 195 | 6 | 不达标 |
| src/modules/user | 50.0% | 266 | 17 | 不达标 |
| src/modules/project | 55.5% | 182 | 8 | 不达标 |
| src/modules/comment | 61.0% | 210 | 8 | 不达标 |
| src/modules/notification | 61.5% | 187 | 5 | 不达标 |
| src/config | 66.7% | 12 | 5 | 达标线附近 |
| src/modules/agents | 69.6% | 365 | 15 | 压线 |
| src/common | 70.1% | 154 | 11 | 压线 |
| src/modules/task | 70.4% | 595 | 18 | 压线（核心类需80%） |
| src/modules/vote | 70.9% | 86 | 5 | 压线 |
| src/modules/category / tag | 71.6% | 各67 | 各6 | 达标 |
| src/modules/attachments | 87.0% | 207 | 7 | 达标 |
| src/modules/auth | 87.4% | 269 | 17 | 达标 |
| src/modules/agent-api | 88.0% | 192 | 8 | 达标 |
| src/modules/admin | 92.3% | 13 | 2 | 达标 |
| src/modules/templates | 97.1% | 137 | 9 | 达标 |
| src/modules/permission | 100% | 7 | 1 | 达标 |

## 三、缺口Top10（按 未覆盖行数x业务权重 排序）

| # | 模块 | 现状→目标 | 缺口估算 | 工作量 | 说明 |
|---|------|-----------|----------|--------|------|
| 1 | modules/task | 70.4%→80% | ~60行 | **L** | 最大核心模块，补乐观锁/状态机/过滤边界分支 |
| 2 | modules/user | 50.0%→80% | ~80行 | **M** | 用户管理CRUD+校验分支 |
| 3 | modules/comment | 61.0%→80% | ~40行 | **M** | 评论/提及/历史线 |
| 4 | modules/agents | 69.6%→80% | ~40行 | **M** | admin/agents域（TD-005收敛后合约锁已有，补分支） |
| 5 | modules/notification | 61.5%→80% | ~35行 | **M** | 通知分发分支 |
| 6 | modules/project | 55.5%→80% | ~45行 | **M** | 项目成员/项目CRUD |
| 7 | modules/statistics | 42.6%→70% | ~55行 | **M** | 统计聚合查询 |
| 8 | src/database | 0.4%→分析性覆盖 | — | **M** | migrations已由replay门禁守护（CI等价覆盖）；补实体列约束spec即可，不强求行覆盖 |
| 9 | src/common | 70.1%→85% | ~25行 | **S** | 公共工具/过滤器 |
| 10 | modules/realtime | 0%→70% | ~6行 | **S** | 小件顺手清 |

## 四、工作量汇总（切窗后执行）

- 用例规模：约**90-110个新测试用例**
- Agent执行量：**约4-6小时**（集中会话，建议切窗后两批执行：批次1=task+user+agents（核心域），批次2=comment/notification/project/statistics/common/realtime）
- 完成后预期：src口径 24.2%→**≥75%**，核心模块≥80%

## 五、度量卫生建议（本报告发现，切窗后随卫生批执行）

1. coverage配置缺 coveragePathIgnorePatterns：dist/（5790行）、lcov-report/、根目录一次性脚本（check-*/fix-*.js等40+个）全部计入分母，**稀释真实覆盖率约10pct**——建议白名单化
2. 历史覆盖率口径（42.19%/80.26%）无落档依据，建议本报告作为新基线锚点
3. 建议CI加coverage门槛守卫（<70% fail），防回退

---
_实测基线267dd0f，数据可复现：cd backend && npm run test:cov_
