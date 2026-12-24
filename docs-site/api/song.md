# 曲库与试听

本实例管理曲目和文件。服务端生成曲目编号与自定义段落标识。客户端不能指定存储路径或任意外部音频 URL。

## 检索

登录后请求 `GET /catalog/tracks`，取得 `{ list, total, page, page_size }`。`GET /catalog/artists` 返回可选歌手名称数组。

| 参数 | 用法 |
| --- | --- |
| `q` | 一个搜索框查询歌名、歌手、关联词、歌曲别名与两种共享别名。最多 160 字符 |
| `artist` | 按完整歌手名称筛选 |
| `style` | `kpop`、`home`（宅舞）、`other`、`unclassified`（未分类） |
| `order` | `recent`（默认，按编号倒序）、`artist`、`title`、`style` |
| `page`、`page_size` | 默认 1、20。先过滤再分页，每页最多 100 首 |

例如 `GET /catalog/tracks?q=新星&style=home&order=title` 可以得到如下曲目。

```json
{
  "id": 18,
  "title": "出发前",
  "artist": "新星组合",
  "topic": "夏夜系列",
  "styles": ["home", "other"],
  "version": 3,
  "clips": [
    { "key": "full", "name": "全曲", "caption": "", "preview": false },
    { "key": "hook", "name": "副歌", "caption": "", "preview": true }
  ]
}
```

搜索会忽略大小写、空白和部分标点。防重复使用更严格的歌手和歌名组合，保留标点差异。多分类可命中任一标签，投稿只按第一项归类。空数组表示未分类。

## 管理曲目

下列 `/studio` 操作仅允许管理员。`GET /studio/tracks` 支持上述条件及 `view=active|archive`，额外返回 `archived`、`aliases`、`artistGroup`、`topicGroup` 和段落的 `retired` 状态。

用 `POST /studio/tracks` 添加曲目。

```json
{
  "title": "出发前",
  "artist": "新星组合",
  "topic": "夏夜系列",
  "styles": ["home", "other"],
  "aliases": ["出发"],
  "extras": [{ "name": "间奏", "caption": "第二段动作开始处" }]
}
```

- `title`、`artist` 必填，分别最多 256、128 字符。`topic` 最多 160 字符。每组别名最多 20 条，每条最多 80 字符，单条不含逗号。
- `full`、`hook` 由服务端保留。最多添加 24 个自定义段落，名称最多 64 字符，说明最多 256 字符。创建后得到 `{ id, version }`，重新查询即可取得自定义段落的 `key`。
- `PUT /studio/tracks/:id` 提交完整资料和当前 `version`。`extras` 包含已有的全部自定义段落，保留各自 `key`，用 `retired: true` 归档，用 `false` 恢复。新段落省略 `key`。不能借省略旧段落删除历史。
- `PATCH /studio/tracks/:id/visibility` 接收 `{ "version": 3, "archived": true }`。下架后停止检索、试听和新投稿。历史投稿保留。恢复时传 `false` 和最新版本。

## 共享别名

`PUT /studio/tracks/:id/terms` 修改当前歌手或当前关联词的整组别名。同组其他曲目会立即使用新词。不同范围独立维护。

```json
{ "scope": "artist", "trackVersion": 3, "version": 0, "aliases": ["星团", "Nova"] }
```

`scope` 为 `artist` 或 `topic`。`trackVersion` 从曲目读取。`version` 从对应的 `artistGroup` 或 `topicGroup` 读取，尚未写入时为 0。没有关联词的曲目须先填写 `topic`。提交空数组清除该组。冲突时重新读取并检查他人的编辑。

## 导入与下载

1. `GET /studio/tracks/sheet?kind=blank` 下载 XLSX 模板。`kind=active` 导出可选曲目的基础资料，不含共享别名、自定义段落、文件和存储地址。
2. 首表依次为歌名、歌手、分类、关联词、歌曲别名、全曲文件名、副歌文件名。分类可写 KPOP、宅舞、其他，多个值用逗号分隔。文件名选填，仅填含扩展名的名称。网页也可粘贴这些列的制表符分隔文本。
3. `POST /studio/tracks/sheet` 用 multipart 字段 `file` 上传工作簿。最多 1 MB、200 行数据。保留模板表头，使用文本或数字，移除公式、外链、合并单元格和嵌入内容。返回 `{ rows: [{ track, full, hook }] }`，尚未入库。
4. 提取每行 `track`，用 `POST /studio/tracks/import` 提交 `{ rows: [...] }`。每行仅含 `title`、`artist`、`styles`、`topic`、`aliases`。返回 `{ preview, stamp }`，检查每一行的 `duplicate`。
5. 再向同一路径提交相同顺序、内容的 `rows` 和 `confirm: stamp`。已有曲目、归档曲目或批内重复都会阻止整批写入。成功后 `{ added, tracks: [{ id, version }] }` 按输入顺序返回。
6. 音频独立上传。网页分别匹配全曲和副歌文件，同一栏不允许重名或重复引用。上传失败时已添加的曲目仍在，请从曲库中补传对应文件。

## 上传与试听

`PUT /studio/tracks/:id/audio/:key` 接收 multipart 字段 `file` 和 `version`。仅支持 MP3 或 FLAC，单个文件最多 30 MB。替换成功后使用响应里的新版本继续编辑。管理员应事先核实素材的使用和分发授权。

当 `preview` 为 `true` 时，登录用户可请求 `GET /catalog/tracks/:id/audio/:key`。响应为文件流，支持单个 `Range: bytes=0-1023`、开放末尾或后缀区间。正常整文件为 `200`，部分内容为 `206`。客户端随请求发送授权头，播放完及时回收 Blob URL。

授予试听权限意味着该账号可以读取该段落文件。需要限制试听长度时请仅上传可分发的片段。
