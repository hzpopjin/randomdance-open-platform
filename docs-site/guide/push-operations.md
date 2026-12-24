# 通知配置与排查

## 默认值

默认 `PUSH_LIVE_ENABLED=false`。只使用曲库、投稿、报名时，可以不配置通知功能。保存通道密钥、设备令牌和投递内容时，必须使用独立的 `PUSH_CONFIG_ENCRYPTION_KEY`。在部署机器本地执行 `openssl rand -base64 32` 生成，妥善备份。请勿复用登录或存储密钥。

## 通道配置字段

后台通过 `GET /admin/push-channels` 获取当前可用的字段和必填项。下表说明本实现的配置结构，使用本实例所属应用的独立配置。

| 通道 | 主要字段 | 保密字段 |
| --- | --- | --- |
| APNs 沙盒、生产 | `teamId`、`keyId`、`bundleId` | `authKey` |
| 华为 | `appId`、`packageName` | `appSecret` |
| OPPO | `appId`、`packageName`、`channelId`、`category` | `appKey`、`appSecret` |
| 小米 | `appId`、`packageName`、`channelId` | `appSecret` |
| 荣耀 | `appId`、`packageName` | `appKey`、`appSecret` |
| vivo | `appId`、`packageName`、`templateId` | `appKey`、`appSecret` |

OPPO 和小米的设备验证需要 `verificationChannelId`，vivo 的验证需要 `verificationTemplateId` 和 `verificationCodeKey`。模板参数须与管理员配置的模板一致。保密字段只返回是否存在。省略表示保留，显式 `null` 表示清除。

## 故障处理

| 现象 | 建议操作 |
| --- | --- |
| 配置不可用或返回 503 | 检查独立密钥的编码和长度、数据库读写权限。更换密钥前保留恢复方案 |
| `live` 返回 403 | 确认全局开关及账号范围。开发和联调保持 `dry_run` |
| 版本冲突 | 刷新配置、设备或通知详情后检查改动，避免覆盖其他操作者 |
| `claimed` 或 `delivery_unknown` | 保留记录并人工核实，不自动重发 |
| 设备已撤回 | 停止投递，只有设备持有人可重新登记和同意 |

真实发送需要独立应用、厂商授权、设备验证和专门验收。仓库不附带厂商凭据。模拟时不会检查厂商后台或真机送达。代理和错误收集工具应排除凭据、验证码、访问令牌、通知正文和设备标识。
