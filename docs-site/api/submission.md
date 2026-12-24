# 投稿与审核

## 提交一张歌单

先读取 [场次](/api/session) 和 [曲库](/api/song)，再用参与者身份请求 `POST /requests`。同场可混选库内歌曲和手填歌曲，每次 1 至 50 首。下面的编号、版本和段落需替换为本实例实际返回的值。

```json
{
  "eventId": 7,
  "entries": [
    { "trackId": 18, "version": 3, "clip": "hook", "note": "先留两个八拍" },
    {
      "manual": { "title": "六月的风", "style": "home" },
      "clip": "instruction",
      "instruction": "从第二段开始，到最后一个转身",
      "reference": "排练视频第 2 P",
      "note": "双人版本"
    }
  ]
}
```

| 条目 | 必填和可选项 |
| --- | --- |
| 库内 | `trackId`、`version`、`clip` 必填。`clip` 取可选段落的 `key`，可以是 `full`、`hook` 或自定义段落的标识 |
| 手填 | `manual.title`、`manual.style`、`clip` 必填。分类支持 `kpop`、`home`、`other`。KPOP 必填 `manual.artist`，其他分类可省略歌手 |
| 手写段落 | 仅手填项可选 `clip: "instruction"`，此时必须提供 `instruction`，最多 256 字符。手填也可选 `full` 或 `hook` |
| 通用 | `reference` 最多 1024 字符，可填链接、分 P 或文字。`note` 最多 512 字符。保留输入原文 |

同一首只能选择一个段落。歌手与歌名会作 Unicode 规范化、忽略大小写、首尾空白和连续空白。手填与所选库内项相同时也会拒绝整单。改选时替换原条目并保留位置、参考和备注。

成功返回 `{ id }`。同一账号在同一有效场次重试相同内容，返回原编号。新单按服务器当前曲目版本和可用段落校验，已变更的曲目需要重新选择。提交时保存歌名、歌手、分类及段落快照，后续改名或归档不会重写历史。

## 查询我的记录

- `GET /requests?page=1&page_size=10` 仅返回本人投稿。
- `GET /requests/:id` 读取本人详情。`songs` 按原顺序列出 `song_id`、`song_name`、`artist_name`、`clip`、`original_category`、`category`、`reference` 与 `note`。手填曲目的 `song_id` 为空。

## 主办方审核

主办方只可操作归属自己的场次。管理员可管理全部场次。修改和删除按整单执行。批量操作最多 100 个编号，其中任一记录越权或不存在，整批都不修改。

| 方法与路径 | 参数和结果 |
| --- | --- |
| `GET /desk/requests` | 可传 `page`、`page_size`、`session_id`、`status` 和按账号或昵称匹配的 `keyword` |
| `GET /desk/requests/:id` | 投稿人、场次、审核状态、审核意见和逐条歌曲 |
| `POST /desk/reviews` | `{ "ids": [51, 52], "status": "approved", "review_comment": "已收录" }` |
| `PATCH /desk/requests/:id/entries/:entry` | `{ "category": "home" }`。只允许调整手填条目。`:entry` 是明细编号 |
| `DELETE /desk/requests` | JSON 体 `{ "ids": [51] }`。永久删除指定表单及明细 |
| `GET /desk/summary` | 可传 `session_id`。返回所有审核状态的投稿量、场次分布、库内与手填热度 |

审核状态为 `pending`（待审核）、`approved`（已收录）、`rejected`（已拒绝）。只有已收录项进入[选段汇总](/api/export)。手填分类可调整为 `kpop`、`home`、`other` 或 `unclassified`，改到 KPOP 仍需有歌手。原分类始终保留。
