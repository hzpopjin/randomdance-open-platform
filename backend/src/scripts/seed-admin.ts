import 'reflect-metadata';
import { databaseOptions } from '../database';
import { DataSource } from 'typeorm';
import { hash } from 'bcryptjs';
import { User, UserRole } from '../modules/users/entities/user.entity';

async function seedAdmin() {
  const password = process.env.BOOTSTRAP_PASSWORD;
  if (!password || password.trim().length < 12 || Buffer.byteLength(password) > 72) {
    throw new Error('请为本次初始化设置 BOOTSTRAP_PASSWORD，至少 12 个字符，最多 72 字节');
  }
  const db = await new DataSource(databaseOptions()).initialize();
  try {
    const users = db.getRepository(User);
    if (await users.countBy({ role: UserRole.ADMIN })) {
      console.log('已有管理员，跳过初始化');
      return;
    }
    await users.insert({
      username: 'admin', password: await hash(password, 12),
      role: UserRole.ADMIN, nickname: '管理员', organizer_name: '系统主办方',
    });
    console.log('已创建管理员 admin，请移除初始化环境变量');
  } finally {
    await db.destroy();
  }
}

seedAdmin().catch((error) => {
  console.error(error.message?.startsWith('请为本次') ? error.message : '初始化失败，请检查数据库、表结构和用户名是否可用');
  process.exitCode = 1;
});
