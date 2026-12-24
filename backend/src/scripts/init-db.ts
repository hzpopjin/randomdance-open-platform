import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { databaseOptions } from '../database';

async function run() {
  const db = await new DataSource(databaseOptions()).initialize();
  try {
    const tables = await db.query('SHOW TABLES');
    if (tables.length) {
      console.error('数据库非空，已停止。请使用独立空库初始化。');
      process.exitCode = 1;
      return;
    }
    await db.synchronize();
    console.log('已创建开放平台数据表，服务启动时不会自动修改表结构。');
  } finally {
    await db.destroy();
  }
}

run().catch((error) => {
  const code = /^[A-Z0-9_]+$/.test(error?.code) ? error.code : '';
  console.error('初始化失败，请检查数据库连接、权限和表结构。', code);
  process.exitCode = 1;
});
