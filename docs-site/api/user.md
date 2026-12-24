# 用户管理

注册、游客、登录和本人资料见[登录与权限](/guide/authentication)。以下接口仅供管理员使用。用户编号由当前站点生成。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /admin/users` | 分页查询。支持 `page`、`page_size`、`keyword`、`role`，其中 `role=0` 代表普通参与者 |
| `GET /admin/users/:id` | 查询用户详情，包含状态、角色和主办方展示名 |
| `POST /admin/users` | 创建账号。提供 `username`、`password`，可传 `nickname`、`phone`、`email`、`role`、`organizer_name` |
| `PUT /admin/users/:id` | 修改其他账号的昵称、手机、邮箱或主办方展示名 |
| `PUT /admin/users/:id/role` | 提交 `{ "role": 2, "organizer_name": "周末舞社" }` 更新角色 |
| `PUT /admin/users/:id/status` | 提交 `{ "status": 0 }` 停用账号，传 `1` 启用 |

`role` 可为 0（普通用户）、1（管理员）或 2（主办方）。角色 2 需要展示名。游客不能升级为主办或管理员。管理员不能通过这些接口改自己的角色或状态。

创建前请确认管理员或主办身份。重复用户名返回 `409`。本人资料和密码通过 `PATCH /identity/profile` 维护。
