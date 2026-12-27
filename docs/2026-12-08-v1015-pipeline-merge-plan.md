# v1.0.15 PROD窗前合流预案（dev1预演 2026-12-08 05:25）

- 预演方式：`git merge --no-commit --no-ff f0a55be` dry-run即弃（工作树已回滚，分支零污染）
- 实证结果：**冲突文件仅1个** = `backend/src/modules/notification/notification.service.ts`
- v1.0.14收尾批（f0a55be）改动面：债①SSE显式`X-Accel-Buffering:no`（controller侧，自动合并）+债②removeMany空body守卫400（controller侧，自动合并）+**persistAndPublish头部recipient域断言**（service侧，与管道挂点同区=唯一冲突源）+Logger注入

## 冲突解剖
| 侧 | 改动 | 位置 |
|---|---|---|
| v1.0.14 (f0a55be) | recipient域断言（recipientUserId必须∈users.id域，跨域drop+log不落库不fan-out）+Logger注入 | persistAndPublish头部+imports+constructor |
| 管道 (60f0833) | shouldCreate谓词挂点（save前偏好过滤）+Redis可选注入+返回类型`Notification|null` | 同方法头部+同区域 |

## 窗前合并预案（预计15min，dev1执行，QA窗口口径复跑）
1. imports/constructor：**并集合并**（Logger与Redis注入互不重叠，trivial）
2. persistAndPublish头部**双守卫有序叠加**：
   - 第一道：v1.0.14域断言（数据正确性防线，护全部写入点）——跨域recipient先drop，不消耗偏好缓存读（无效收件人无偏好语义）
   - 第二道：shouldCreate偏好过滤
3. **顺手完成v1.0.14遗留"议形化"**：其`return null as unknown as Notification`强转hack——管道返回类型变更后可直`return null`（v1.0.14注记"v1.0.15议形化"的既定落点）
4. controller侧改动自动合并，零干预
5. 合并后回归：70/70全量 + v1.0.14 R系套件复跑（QA窗窗口径，digest三方核验照QA合流提醒执行）
