# 请求约定

开放平台 2.0 使用同源前缀 `/open/v2`。本地 API 默认位于 `http://127.0.0.1:3002/open/v2`。后续页面省略前缀，`:id` 等位置用本实例返回的标识替换。

## 最小请求

```bash
curl -fsS http://127.0.0.1:3002/open/v2/appearance
```

默认响应为

```json
{ "code": 0, "message": "success", "data": { "theme": "ocean" } }
```

- JSON 请求使用 `Content-Type: application/json`。成功的 `POST` 通常返回 `201`，其他请求通常返回 `200`。以 HTTP 状态和 `code` 共同判断结果。
- [登录](/guide/authentication)后使用 `Authorization: Bearer <token>`。认证信息仅发送到本实例。直传对象存储时只使用上传协议返回的请求头。
- 分页通常使用 `page`、`page_size`，从 1 开始，每页最多 100 项。普通分页默认每页 10 项，曲库默认 20 项。公开场次列表和部分通知接口使用独立的列表约定。
- JSON 体内的编号和版本使用数字。曲库、投稿和段落确认严格校验字段。不要把整个查询结果回传为写入参数。
- 工作簿、音频响应为二进制流。失败时检查 HTTP 状态和响应类型，避免把错误 JSON 当作文件保存。

## 业务路径

| 目标 | 从这里开始 |
| --- | --- |
| 注册、登录、恢复游客 | [身份与权限](/guide/authentication) |
| 选择主办和活动 | [主办方](/api/organizer) · [场次](/api/session) |
| 维护、检索、试听 | [本地曲库](/api/song) |
| 选歌、审核、确认、下载 | [投稿与审核](/api/submission) · [汇总与导出](/api/export) |
| 路演报名与表演顺序 | [报名](/api/roadshow-registration) · [选位](/api/roadshow-position) · [素材](/api/upload-tos) |
| 配置活动服务通知 | [通知与设备](/api/push) |
| 管理账号与站点 | [用户管理](/api/user) · [站点接口](/api/system) |

后台的「API 文档」提供按方法、路径、描述搜索的接口目录。[错误处理](/api/errors)说明了需要重新登录、刷新或重新比对的情况。
