# Web 与文档站

## 开发

在 `admin-web` 目录依次运行 `npm ci`、`npm run dev`。页面使用 React、TypeScript、Ant Design 和 Vite。开发代理仅转发本地 `/open/v2` 和 `/uploads`。发布时使用 `npm run build` 的 `dist` 输出。

| 位置 | 职责 |
| --- | --- |
| `src/config/routes.tsx` | 用户端和管理端路由及角色入口 |
| `src/stores/authStore.ts`、`src/utils/request.ts` | 登录会话、游客恢复、鉴权请求与过期响应 |
| `src/pages/playlist` | 维护曲库、表格比对、段落与投稿选歌 |
| `src/components/catalog` | 筛选、试听、明细桌面表格和移动卡片 |
| `src/utils/playlist.ts`、`src/utils/importTracks.ts` | 选段、输入校验、表格粘贴与文件配对 |
| `src/pages/submission` | 管理投稿、审核与场次汇总 |
| `src/pages/api-docs` | 内置接口索引 |

`npm test` 运行浏览器逻辑测试。`npm run lint` 运行类型检查，`npm run build` 也会先检查类型。

## 手工回归

1. 管理员保存主题，上传模板，分别配对全曲和副歌。更换工作簿后确认已选文件仍在。核对重复、缺少和未匹配文件提示。
2. 添加自定义段落，维护歌手和关联词别名。以参与者身份分别用别名及分类检索。
3. 在窄屏混选曲目，填写备注后改选段落。确认歌曲顺序和备注保留，投稿详情清晰可读。
4. 用第二个参与者提交不同段落。主办收录两单，检查待确认项，再从两个窗口确认。旧窗口应提示刷新。
5. 下载工作簿。检查每首曲目只有一个待播段落，逐条表仍能查到原始要求。

## 文档

在 `docs-site` 运行 `npm ci` 和 `npm run docs:dev`。`npm run docs:build` 会检查内部链接。默认部署路径为 `/docs/`。只发布 `.vitepress/dist`，不要部署文档源码目录。
