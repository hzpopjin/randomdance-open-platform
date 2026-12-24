# 登录与权限

所有路径以 `/open/v2` 开头。登录成功后，在需要身份的请求中发送 `Authorization: Bearer <token>`。不要将凭据放进 URL、埋点或错误报告。

## 正式账号

| 方法与路径 | 参数或结果 |
| --- | --- |
| `POST /identity/register` | `username`、`password` 必填。可选 `nickname`、`phone`、`email`。仅注册普通用户 |
| `POST /identity/login` | `username`、`password`。返回 `{ token, user }` |
| `GET /identity/profile` | 读取本人资料 |
| `PATCH /identity/profile` | 按需更新 `nickname`、`phone`、`email`。修改密码需要同时提供 `currentPassword` 和 `password` |
| `POST /identity/logout` | 使用当前令牌撤销本次登录。客户端同时清除本地凭据 |

用户名由 3 至 32 个字母、数字或下划线组成。注册和修改密码需要 6 至 64 个字符，且不得超过 72 字节。初始化管理员使用更高的最低长度。密码更新成功后，当前会话保留，其他登录会话会失效。

## 游客

首次访问发送 `POST /identity/guest`，请求体为 `{}`。响应中的 `data` 包含 `token`、`user`、`guest_id`、`guest_secret`。只有后两个字段一起使用才能恢复同一游客。

```js
const response = await fetch('/open/v2/identity/guest', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(savedProof ?? {}),
})
const result = await response.json()
if (!response.ok || result.code !== 0) throw new Error(result.message)
const { token, guest_id, guest_secret } = result.data
```

其中 `savedProof` 是客户端先前保存的 `{ guest_id, guest_secret }`，首次为空。游客凭据等同于登录凭据。应用会在明确退出时清除本地凭据。丢失凭据后无法凭设备编号找回记录，注册正式账号也不会自动合并游客数据。游客不能设置密码或提升角色。

## 权限范围

| 身份 | 可用功能 |
| --- | --- |
| 未登录 | 查看场次、主办方与主题，注册或登录 |
| 普通用户或游客，角色 0 | 查曲库、试听、投稿和报名，查看本人记录 |
| 主办方，角色 2 | 管理本人场次下的报名、选位、投稿、汇总和下载，维护本账号通知 |
| 管理员，角色 1 | 管理全部场次、用户、曲库和站点设置。通知数据仍按操作账号隔离 |

令牌只在签发它的部署中使用。服务端校验签发范围、有效期和会话，再读取数据库中的角色与启用状态。遇到 `401` 请重新认证，`403` 表示当前账号无权操作。跨主办读取单条记录可能返回 `404`。
