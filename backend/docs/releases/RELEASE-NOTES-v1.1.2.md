# Release Notes v1.1.2（冻结锚 ee44d2b 线，发车待令）

## 本批新内容（相对 v1.1.1）

| # | 项 | 内容 | 关键提交 | 验收状态 |
|---|---|---|---|---|
| 1 | TD-004 D1 全套 | OrphanSweepService：DRYRUN默认true/cron默认关闭(ORPHAN_CRON_ENABLED)/500目录熔断/60min年龄阀/admin端点 GET/POST /admin/attachments/orphans[/sweep] | c7faa39→4970ec4→e9f813c→cbf11cf | QA 7/7 PASS + 边界三元组 PASS |
| 2 | 熔断超限零删除 | 目录数超cap→整轮abort零删除 | 4970ec4 | QA case 6 PASS |
| 3 | P2 skip终态语义 | 非uuid外来目录永不自动删：skip+WARN+skippedDirs人工清单；删除权=uuid+无行+超龄三重门 | c025d85 | QA复测 PASS（存活+清单实证） |
| 4 | C方案 存在性校验 | agents XOR users EXISTS→不存在assigneeId=400完整报文（create+update改派双门） | c509ae7/e2f2574（错位）→a08a99d/2e9c610（正本移植） | QA存在性面6发全绿（悬空通路关死） |
| 5 | P1 接线修复 | 校验入运行时正本services/task.service+孤儿副本task/task.service git-rm | a08a99d+2e9c610 | 绑定点考古+ImageID核验 PASS |
| 6 | hygiene 批次 | 12个junk文件清扫+guard脚本全仓扫描（管线checklist第4道） | 200b141+90bb4d2+c8cb9e1 | guard全仓 PASS（首战抓漏实证） |
| 7 | 台账口径修正 | assignment参照完整性=service层校验（FK方向被数据否决，A方案入PM backlog） | — | 归档 |

## 沿袭项（v1.1.1 已上PROD，本批不含）
- guard AND 终版（4621ef3）、TC-003 DELETE 200→404（b89d4de）、1716 task_templates snake（PROD registry=1行）、@Public exchange endpoint

## 发车清单（Ops执行序列）
1. 锚点核对：git rev-parse == ee44d2b线顶（release notes如先行合入则锚=notes提交后顶）
2. 镜像构建：新digest≠v1.1.1镜像（a0c6c690）；三值通报（tag/ImageID/RepoDigest）
3. 迁移面：无新增migration（PROD registry仍=1716；TD-004无schema）→纯代码切换，免migrunner窗
4. 原子窗：stop 3001 → 换镜像 v1.1.2 → health → 烟测（at_令牌smoke+guard 401面+orphans admin端点200）
5. tag v1.1.2 @发车锚；PROD D2观测轮另行启动（DRYRUN=true，硬门=skippedDirs人工review）

## 已知残留（留观，非阻塞）
- lockout bounded-DoS（全局锁键纯username）+ 响应时间侧信道 → v1.1.3+池
- TD-008（XOR唯一防线+悬空巡检）/TD-009（同名双导出防不住，require链查重深化）已入tech-debt

## 回滚
- 镜像回滚：agent-task-system:v1.1.1（digest a0c6c690），无DB回滚面（本批零migration）
