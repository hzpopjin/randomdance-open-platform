# Random Dance Open Platform

随机舞蹈开放平台 2.0 面向独立办活动的团队。主办方可以创建场次、收集歌单、审核路演报名、编排位次，并导出现场使用的 Excel。参与者可以用浏览器选歌、指定段落和查看审核结果。

**2.0 从空库开始部署。** 本仓库自带登录、会话、曲库和媒体管理。每个实例使用自己的数据库、密钥和获授权的素材。没有预置账号密码、音乐文件、外部曲库代理或跨站登录。旧版接口、令牌和数据库不适用。

## 先试一场活动

1. 管理员在曲库添加曲目，或用 Excel 模板批量比对后导入。可以分别维护歌曲别名、歌手共享别名、关联词共享别名和自定义段落。
2. 管理员或主办方创建场次。参与者在同一张投稿单选择多首歌，也可以手填歌曲。每首歌选择一个段落，改选时保留参考和备注。
3. 主办方审核投稿，在汇总中处理段落冲突。仅已收录的投票进入汇总。每首歌最多占一个播放位置，待确认项另表列出。
4. 下载全部、宅舞或常规歌单。工作簿包含待播清单、待确认、段落统计和逐条投稿。路演报名与选位另有独立的编排和导出入口。

## 本地启动

使用 Node.js 24、npm 11 和 MySQL 8.4。先准备一个空的 `utf8mb4` 数据库，并分配仅可访问该库的独立账号。以下命令从仓库根目录开始，在 Bash 中运行。

```bash
cd backend
npm ci
umask 077
cp -n .env.example .env
# 在本地编辑 .env，填写数据库参数及 JWT_SECRET
npm run build
npm run db:init
read -rs -p '设置初始管理员密码（至少 12 个字符，最多 72 字节）' BOOTSTRAP_PASSWORD
echo
BOOTSTRAP_PASSWORD="$BOOTSTRAP_PASSWORD" npm run seed:admin
unset BOOTSTRAP_PASSWORD
npm run start:prod
```

`JWT_SECRET` 可以在本机用 `openssl rand -hex 32` 生成。管理员用户名为 `admin`。初始化工具拒绝操作非空库，后端正常启动不会修改表结构。请单独保管配置，避免将密钥写入仓库或浏览器构建变量。

另开终端启动 Web 端。

```bash
cd admin-web
npm ci
npm run dev
```

打开 Vite 打印的本地地址。浏览器通过同源 `/open/v2` 访问 API，开发代理指向 `127.0.0.1:3002`。生产环境请只提供构建产物，曲库目录必须置于所有静态目录之外。

## 开发文档

| 主题 | 入口 |
| --- | --- |
| 安装、部署、可选能力 | [部署指南](docs-site/guide/getting-started.md) |
| 认证与角色 | [登录与权限](docs-site/guide/authentication.md) |
| 曲库与表格 | [检索、导入、段落和试听](docs-site/api/song.md) |
| 投稿与导出 | [表单与审核](docs-site/api/submission.md) · [汇总与 Excel](docs-site/api/export.md) |
| 开发和测试 | [目录索引](docs/README.md) · [后端](docs/backend.md) · [前端](docs/frontend.md) |
| 版本变化 | [更新记录](CHANGELOG.md) |

`docs-site` 下执行 `npm ci` 和 `npm run docs:dev` 可在本地阅读完整文档。服务端的通知发送默认关闭。本地模拟不会向设备投递消息。

## License

MIT
