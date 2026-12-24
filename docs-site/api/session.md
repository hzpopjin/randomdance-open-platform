# 场次管理

## 公开浏览

`GET /sessions` 返回未取消场次，按活动时间倒序排列。用 `organizer_id` 指定[主办方](/api/organizer)。响应 `data` 包含 `list` 和 `total`，列表带投稿与报名数量。

`GET /sessions/:id` 返回单场详情，含 `is_cancelled`。历史详情可显示取消状态。参与者提交前应检查该状态。

## 新建场次

主办或管理员使用 `POST /admin/sessions`。下例适用于无需用户选位的场次。

```json
{
  "name": "周末随舞",
  "event_date": "2030-06-22 18:00:00",
  "location": "市民广场",
  "roadshow_selection_enabled": false
}
```

`name`、`event_date` 和 `location` 必填。活动时间请按部署所在地统一填写。可补充 `registration_start`、`registration_end` 和 `venue_info`。主办方创建的场次归本人，管理员可通过 `organizer_id` 指定归属。

## 路演选位

| 字段 | 规则 |
| --- | --- |
| `roadshow_selection_enabled` | 布尔值，默认关闭 |
| `roadshow_selection_open_at` | 启用时必填，早于活动开始 |
| `roadshow_slot_minutes` | 每组 1 至 60 分钟，整数。关闭选位时省略默认为 5 |
| `roadshow_halftime_delay_minutes` | 中场延后 0 至 360 分钟，整数。关闭选位时省略默认为 60 |

新建并启用选位时，必须明确给出两项时长。更改场次时按保存后的配置整体检查。[路演选位与编排](/api/roadshow-position)使用这些值安排时间。

## 管理操作

| 方法与路径 | 行为 |
| --- | --- |
| `GET /admin/sessions` | `page`、`page_size` 分页，包含已取消场次。主办方仅查看本人的场次 |
| `PUT /admin/sessions/:id` | 更新活动信息，主办方无法改归属 |
| `PUT /admin/sessions/:id/cancel` | 取消活动，保留历史记录 |
| `PUT /admin/sessions/:id/restore` | 恢复场次 |
| `DELETE /admin/sessions/:id` | 仅允许删除没有报名或投稿的场次，否则返回 `409` |

同一个场次可以收集多种分类的歌曲，无需在创建场次时预先选择分类。
