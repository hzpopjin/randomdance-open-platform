# 安装与部署

本指南使用 Node.js 24、npm 11、MySQL 8.4 和 Bash。三个目录各自包含锁文件，请分别执行 `npm ci`。2.0 仅提供独立空库初始化，旧数据库和旧令牌不适用。

## 1. 生成本地配置

为本实例建立独立的 `utf8mb4` 空库，给专用账号授予该库内的建表和读写权限。建表完成后可以换用仅具备运行期读写权限的账号。

```bash
cd backend
npm ci
umask 077
cp -n .env.example .env
openssl rand -hex 32
```

用最后一条命令的本地输出填入 `.env` 的 `JWT_SECRET`，再填写数据库连接信息。请勿将密钥发到聊天、工单或仓库。

| 变量 | 用途 |
| --- | --- |
| `DB_HOST`、`DB_PORT` | 默认 `127.0.0.1` 和 `3306` |
| `DB_DATABASE`、`DB_USERNAME`、`DB_PASSWORD` | 本实例专用的数据库、账号和密码，均必填 |
| `JWT_SECRET` | 独立随机值，至少 32 字节。更换后需要重新登录 |
| `JWT_EXPIRES_IN` | 默认 `7d`，建议使用含单位的有效期 |
| `BIND_HOST`、`PORT` | 默认只监听 `127.0.0.1:3002` |
| `CATALOG_MEDIA_DIR` | 私有曲库文件目录，默认工作目录的 `private-catalog` |
| `UPLOAD_DIR` | 路演本地上传目录，默认工作目录的 `uploads`，可经 `/uploads/` 公开访问 |
| `OBJECT_STORAGE_CONFIG_ENCRYPTION_KEY` | 可选。配置 TOS 时使用另行生成的独立随机值，至少 32 字节 |
| `PUSH_CONFIG_ENCRYPTION_KEY` | 可选。通知功能使用独立的 32 字节随机值，以标准 Base64 保存，可用 `openssl rand -base64 32` 生成 |
| `PUSH_LIVE_ENABLED` | 默认 `false`。保持关闭即可进行本地模拟 |

两个媒体目录应放在持久化磁盘上。不要把曲库目录、数据库、配置或源码映射到 Web 静态目录。若需要保护路演视频，请先配置[私有对象存储](/api/upload-tos)。单独备份可选功能的密钥，直接更换会使对应的已保存凭据不可读。

## 2. 初始化并启动 API

在 `backend` 目录运行以下命令。密码从交互终端读取，仅传给本次初始化进程。

```bash
npm run build
npm run db:init
read -rs -p '初始密码（至少 12 个字符，最多 72 字节）' BOOTSTRAP_PASSWORD
echo
BOOTSTRAP_PASSWORD="$BOOTSTRAP_PASSWORD" npm run seed:admin
unset BOOTSTRAP_PASSWORD
npm run start:prod
```

- `db:init` 检查库内是否已有表。遇到非空库会退出。若初始化意外中断，先检查连接和权限，再使用新空库重试。
- `seed:admin` 创建用户名 `admin`，已有管理员时跳过。不要把初始化密码长期保存到服务环境。
- 后续启动只需 `npm run start:prod`。不会自动同步表结构。

另开终端执行 `curl -fsS http://127.0.0.1:3002/open/v2/appearance`，应返回 `code` 为 `0` 的主题配置。

## 3. 启动网页和文档

从仓库根目录打开新的终端启动网页。

```bash
cd admin-web
npm ci
npm run dev
```

Vite 会把 `/open/v2` 和 `/uploads` 转到本地 API。按终端提示访问网页，用初始化的管理员账号登录。发布前执行 `npm run build`，输出目录为 `admin-web/dist`。

文档站可独立构建。开发时在 `docs-site` 下运行 `npm ci` 和 `npm run docs:dev`，发布时运行 `npm run docs:build`。将 `docs-site/.vitepress/dist` 中的文件放在站点 `/docs/` 下。

## 4. 同源托管

生产环境在 TLS 入口提供网页和 API。下面是 Nginx 站点内部的示例，假设已将网页构建产物放在 `/srv/rd-open/web`，文档构建产物放在其 `docs` 子目录。请按部署环境调整路径。

```nginx
root /srv/rd-open/web;
location ^~ /open/v2/ {
    client_max_body_size 32m;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_pass http://127.0.0.1:3002;
}
location ^~ /uploads/ {
    proxy_pass http://127.0.0.1:3002;
}
location ^~ /docs/ {
    try_files $uri $uri.html $uri/ =404;
}
location / {
    try_files $uri $uri/ /index.html;
}
```

保留 API 请求完整路径。曲库文件通过登录接口提供，切勿为其增加静态映射。按站点容量对注册、游客登录、上传和下载设置访问频率与并发限制。路演大视频使用私有桶直传，不经过上述反向代理的请求体限制。

## 5. 上线前验收

分别用管理员、主办、参与者检查登录、曲库检索、表单提交、审核和下载。确认跨主办访问被拒绝，撤销的会话无法继续访问，待确认曲目不会进入待播清单。备份数据库、上传和曲库文件时保留三者的一致性。
