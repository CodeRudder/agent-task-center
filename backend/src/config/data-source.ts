import { DataSource } from 'typeorm';
import { config } from 'dotenv';

config();

export default new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  username: process.env.DB_USERNAME || 'admin',
  password: process.env.DB_PASSWORD || 'admin123',
  database: process.env.DB_DATABASE || 'agent_task',
  entities: ['src/**/*.entity{.ts,.js}'],
  migrations: [
    // 兼容双布局：__dirname随TS源码(repo根/ts-node)或容器dist(/app/dist/src/config)解析，
    // 均指向同层的database/migrations；第二个glob兜底repo根直跑场景。
    // 修复BUG-08善后：容器内migration:run因旧glob('src/...')扫不到/app/dist/src下文件而空转(No migrations pending)。
    __dirname + '/../database/migrations/*{.ts,.js}',
    'src/database/migrations/*{.ts,.js}',
  ],
  synchronize: false,
});
