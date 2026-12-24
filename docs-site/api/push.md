# 推送配置、设备与通知接口

路径统一省略 `/open/v2`，响应使用 `{code,message,data}`。所有接口均要求当前 JWT；设备及通知记录 ID 为小写 UUIDv4，版本号 `revision` 必须使用最近读取的值。

::: warning 当前运行模式
默认配置关闭真实发送。`live` 配置在全局关闭时返回 HTTP `403`；本地模拟不会验证厂商凭据或真实设备所有权，也不代表送达。
:::

## 通知草稿

管理账号仅可维护本账号的草稿。预览只返回文本，不会向设备发消息。

| 方法和路径 | 用法 |
| --- | --- |
| `GET /admin/notification-drafts` | 当前账号的草稿列表 |
| `GET /admin/notification-drafts/:id` | 读取草稿 |
| `POST /admin/notification-drafts` | `{name,title,body,variables:[{name,required}]}` |
| `PUT /admin/notification-drafts/:id` | 提交完整内容和 `revision` |
| `POST /admin/notification-drafts/:id/archive` | `{revision}` |
| `POST /admin/notification-drafts/:id/restore` | `{revision}` |
| `POST /admin/notification-drafts/:id/preview` | `{revision,values:{event_name:"周末随舞"}}` |

草稿名称最多 80 字符，标题 120，正文 2000。使用 `{{event_name}}` 引用已声明的变量。预览也检查渲染后的长度。发生重名或版本冲突时返回 409。

## 主办方通道配置

基础路径 `/admin/push-channels`，仅已启用、非游客的管理员或主办方可访问，始终仅当前账号的配置和日志。

| 方法 | 路径 | 参数与结果 |
| --- | --- | --- |
| GET | `/admin/push-channels` | 返回 `providers`、`configs`、`live_send_available`。未创建配置为 `revision:0`、`mode:disabled`；密钥只返回 `hasSecrets` 标记 |
| PUT | `/admin/push-channels/:provider` | `{revision,mode,fields,secrets?}`。普通字段整体替换；secret字段省略表示保留，非空字符串替换，`null`明确清除 |
| POST | `/admin/push-channels/:provider/dry-run` | `{revision,scenario,idempotencyKey}`，`scenario`为`accepted`或`rejected`，只接受完整且处于`dry_run`的当前配置 |
| GET | `/admin/push-channels/logs?before=<id>` | 当前账号最新日志，固定最多50条；返回`items`、`nextBefore`，可继续读取 |

`provider`取值：`apns_sandbox`、`apns_production`、`huawei`、`oppo`、`vivo`、`xiaomi`、`honor`。模式为`disabled`、`dry_run`、`live`，后者受全局开关限制。配置本地模拟禁止传入Token、收件人、正文、任意地址或主办ID；结果为`DRY_RUN_ACCEPTED`或`DRY_RUN_REJECTED`，不会联系厂商。

首次创建用`revision:0`；同幂等键同参数可返回原模拟记录，同键换参数返回409。不要用新键掩盖结果不确定的提交。

## 本人设备登记与同意

仅已启用的注册账号可用，游客不可登记；只能管理本人的设备。所有接口返回`Cache-Control: no-store`。

| 方法 | 路径 | 请求 |
| --- | --- | --- |
| GET | `/push-devices` | 本人设备列表，返回`items`，不含设备Token |
| GET | `/push-devices/channels?organizerId=<id>` | 可登记渠道的非敏感信息、应用标识及验证准备状态 |
| POST | `/push-devices` | `{organizerId,provider,appIdentifier,deviceToken,consent:true,idempotencyKey}` |
| POST | `/push-devices/:id/confirm` | `{challengeId,code}`，`code`为八位数字字符串 |
| POST | `/push-devices/:id/withdraw` | `{revision}`，撤回同意并清除加密Token及未完成挑战验证码摘要 |

登记必须明确同意指定主办方。`appIdentifier`须匹配保存的通道应用标识，Token来自该应用原生SDK。本地模拟模式仅产生模拟挑战，不能通过`confirm`变成真实验证设备。真实验证码五分钟有效、最多五次尝试；登记每用户每小时三次/每天十次。

## 主办方单设备通知

基础路径`/admin/push-deliveries`，仅管理员/主办方，始终按当前账号隔离。无批量、营销、定时或自动重试接口。

| 方法 | 路径 | 参数与结果 |
| --- | --- | --- |
| GET | `/admin/push-deliveries/capabilities` | `liveEnabled`、`policy:single_device_service_only`、`approvalTtlSeconds:600` |
| GET | `/admin/push-deliveries/recipients` | 当前主办空间未撤回同意设备，最多200条；pending设备仅可用于本地模拟 |
| GET | `/admin/push-deliveries` | 最新最多100条记录，返回`items`，不含正文 |
| GET | `/admin/push-deliveries/:id` | 本账号记录详情，含解密后的完整标题/正文及模板参数，不含Token |
| POST | `/admin/push-deliveries` | `{deviceId,configRevision,deviceRevision,title,body,mode,idempotencyKey,vivoTemplate?}`，冻结单设备草稿 |
| POST | `/admin/push-deliveries/:id/approve` | `{revision,confirm:true}`，明确确认完整内容和收件设备，批准十分钟有效 |
| POST | `/admin/push-deliveries/:id/execute` | `{revision}`，先持久化一次性领取，再检查版本和同意；默认使用 `dry_run` |
| POST | `/admin/push-deliveries/:id/cancel` | `{revision}`，仅当前`draft`或`approved`记录可取消 |

创建通知的`mode`为`dry_run`或`live`，不提供编辑既有正文接口。标题须非空且最多120个JavaScript字符串长度单位，正文最多2000；OPPO标题/正文各最多50个Unicode码点，小米标题最多49、正文最多127。完整内容JSON最多4096 UTF-8字节，禁止不允许的控制字符。

仅vivo接受`vivoTemplate:{templateId,templateParams}`：模板ID须与通道配置一致；变量名`keywords1`至`keywords999`，最多32项，每值最多1024 UTF-8字节。仍需符合厂商已审核模板，不会把自由标题正文自动映射为模板变量。

同一账号/幂等键/完整内容重复创建返回原记录；同键换内容返回409。配置、设备版本或有效同意变化时必须刷新并重新核对。审批/执行都使用最新记录`revision`，而非创建时版本。

## 状态、错误与保密

常见记录状态：`draft`、`approved`、`claimed`、`simulated`、`canceled`、`blocked`、`provider_accepted`、`provider_rejected`、`delivery_unknown`。适配器的`not_sent`结果持久化为`blocked`。`simulated`表示本地执行，`provider_accepted`仅为厂商接受；二者都不代表设备已收到或阅读。已领取或结果不确定记录禁止自动重试，重启服务不会重新开放执行。

400输入/同意/验证码不正确；401身份无效需重新登录；403角色不符或真实发送全局关闭；404本账号范围内记录不存在；409版本、同意、状态或幂等冲突；503数据库/加密/工作流不可用。错误不回显底层SQL、密钥、Token或厂商原始响应。

配置、Token和通知正文使用独立加密密钥；通用请求日志跳过这些敏感路由。代理/APM也应避免收集其请求体和Authorization头。参见[使用流程](/guide/notifications)与[配置与排查](/guide/push-operations)。
