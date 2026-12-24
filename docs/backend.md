# 服务端开发与验证

在 `backend` 目录使用 Node.js 24 和 npm 11。`npm ci` 安装锁定依赖，`npm run start:dev` 开启本地开发。首次运行先完成[空库初始化](../docs-site/guide/getting-started.md)。

## 模块边界

- `src/main.ts` 创建 Nest 应用和同源前缀。`src/database.ts` 列出实体。只有 `src/scripts/init-db.ts` 允许为独立空库创建表。
- `auth` 签发本实例的 JWT。每次登录分配独立的数据库会话，退出后删除对应会话。鉴权读取用户最新角色和状态。
- `songs` 管理曲库、共享别名、工作簿和本地媒体。曲目和共享别名分别维护版本。管理操作在锁定记录后核对版本。
- `submissions` 校验投稿，保存选段快照和表单指纹。`admin/lineup.ts` 负责分组与最终段落选择。管理页和导出共用同一计算过程。
- `roadshow` 管理报名、素材、位次及编排。`upload` 处理路演上传，与曲库文件目录独立。
- `notification-drafts`、`push-channels`、`push-workflow`、`push-adapters` 分别负责文字预览、配置、设备和审批、发送适配。测试采用本地模拟。
- `system-logs` 只记录排查元信息。`client-events` 接受受限的已登录事件。

## 自动化测试

```bash
npm ci
npm test
```

测试会编译 TypeScript。部分 HTTP 测试需要允许进程临时监听本机回环端口，不依赖厂商服务。

## 隔离集成测试

在**独立测试副本**中准备一套仅供测试的本地 MySQL 空库和随机凭据。不要引用运行中的站点配置。`test-support/lineup.test.cjs` 会写入虚构账号、场次、曲目与投稿，测试数据留在该库中。曲库文件使用临时目录与格式标记。

1. 在该副本的 `backend/.env` 配置测试库连接、独立 `JWT_SECRET` 和 `PUSH_LIVE_ENABLED=false`。如果使用环境文件，请设置当前进程导入配置。不要使用任何真实通道。
2. 在 `backend` 运行以下命令。`rd_open_test` 必须是预先建立的独立空库。

```bash
export NODE_ENV=test DB_HOST=127.0.0.1 DB_DATABASE=rd_open_test
export BOOTSTRAP_PASSWORD="$(openssl rand -hex 20)"
npm run build
npm run db:init
npm run seed:admin
npm run test:integration
unset BOOTSTRAP_PASSWORD
```

测试将启动临时 API 实例，验证账号隔离、跨主办授权、真实 MySQL 事务、审批竞争、工作簿读写、文件区间访问和运行时路由目录。路由断言读取同一仓库的 `admin-web/src/pages/api-docs/index.tsx`。后续复测需要相同的测试管理员密码，或重新准备空库。

## 变更检查

变更接口后同步更新管理端接口目录、Web 服务层和 `docs-site/api`。新增权限边界应覆盖允许访问、未登录、越权和并发修改四种情况。提交前核查暂存文件，不提交环境文件、运行日志、测试数据库或媒体。
