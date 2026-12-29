import { INestApplication } from '@nestjs/common';
import type Redis from 'ioredis';

/**
 * P2-4 (2026-12-30) 测试基建可靠性债根治: AppModule-boot套件跑完后Jest不退出。
 *
 * 根因: @nestjs-modules/ioredis 2.0.2 对连接无任何shutdown钩子（dist内无
 * onApplicationShutdown实现），lazyConnect:false的redis socket在app.close()
 * 后依然存活，Jest事件循环永不排空（"Jest did not exit one second after
 * the test run has completed"，无forceExit时进程挂死）。
 * @nestjs/schedule 4.x orchestrator自带onApplicationShutdown（clearTimeouts/
 * clearIntervals/closeCronJobs），TypeORM由app.close()正常销毁——redis是
 * 唯一泄漏句柄（--detectOpenHandles下quit后即干净退出，实测验证）。
 *
 * 修复约定: 所有boot AppModule的spec一律以closeApp(app)替代app.close()。
 * 连接token格式源证: @nestjs-modules/ioredis/dist/redis.utils.js
 * getRedisConnectionToken(默认连接) => 'default_IORedisModuleConnectionToken'
 * （该函数未从包index再导出；2.0.2为精确锁定版本，常量钉住并注明来源）
 */
const REDIS_DEFAULT_CONNECTION_TOKEN = 'default_IORedisModuleConnectionToken';

export async function closeApp(app: INestApplication): Promise<void> {
  try {
    const redis = app.get<Redis>(REDIS_DEFAULT_CONNECTION_TOKEN, { strict: false });
    await redis?.quit?.().catch?.(() => undefined);
  } catch {
    // 该套件未启用redis provider（module覆盖等场景）——无可关连接，忽略
  }
  await app.close();
}
