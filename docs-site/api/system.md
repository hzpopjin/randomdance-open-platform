# 概览、外观与日志

## 活动概览

`GET /admin/dashboard` 仅供管理员查看。返回 `summary`、`pending`、`trend`、`upcoming_sessions`、`recent_activity` 和 `generated_at`。趋势覆盖近 14 天，摘要包含近 7 天的统计。近期场次按活动时间升序，排除已取消场次。概览不读取系统日志和客户端事件总量。

## 站点外观

`GET /appearance` 公开返回 `{ "theme": "ocean" }` 等主题设置。管理员通过 `PUT /studio/appearance` 提交同样结构。可选颜色为 `ocean`、`iris`、`forest`。这里只接受 `theme`，不能上传样式代码或读取其他配置。

## 客户端事件

需要记录功能使用结果的客户端可登录后发送 `POST /signals`。

```json
{ "area": "catalog", "result": "ok", "platform": "web" }
```

- `area` 可为 `catalog`、`request`、`registration`、`lineup`、`media`、`site`。
- `result` 可为 `ok`、`cancel`、`error`。
- `platform` 可为 `web`、`ios`、`android`、`desktop`，默认 `web`。

服务端生成事件编号，按当前登录用户和接收时间入库。返回 `{ eventId }`。无需也不能提交账号、设备编号、地址、日志原文或任意上下文。事件只代表客户端声明的结果。

## 管理员排查

| 路径 | 功能 |
| --- | --- |
| `GET /admin/client-events` | 分页，支持 `event_type`、`keyword` 筛选 |
| `GET /admin/client-events/:id` | 事件详情 |
| `DELETE /admin/client-events/:id` | 删除单项 |
| `DELETE /admin/client-events/batch` | JSON 体 `{ ids }`，最多 100 项 |
| `GET /admin/system-logs` | 分页，支持 `level`、`type`、`keyword` |
| `GET /admin/system-logs/:id` | 日志详情 |
| `DELETE /admin/system-logs/:id` | 删除单项 |
| `DELETE /admin/system-logs/batch` | JSON 体 `{ ids }` |
| `DELETE /admin/system-logs/clear-filtered` | 按 `level` 或 `type` 删除 |
| `DELETE /admin/system-logs/clear` | 清空系统日志，无法撤销 |

系统日志保留路径、状态、耗时等排查信息。请求体、查询参数、响应正文和异常栈不入库。通知草稿、推送配置、投递和设备登记跳过通用请求日志。请按站点需要限制日志访问范围并定期清理。
