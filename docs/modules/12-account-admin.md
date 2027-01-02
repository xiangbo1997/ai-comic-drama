# 12 账号与管理后台

## 登录

`NextAuth`，邮箱加密码，会话 30 天。状态：已实现。第三方登录、手机号登录、访客试用未实现，需要先申请对应平台的凭证。

- 登录页写明注册赠送的积分，数字读后台设置。邀请链接直接打开注册。还没有自助找回密码，页面写明联系客服。
- 注册按来源地址限流，默认赠送积分。用邀请码注册时，双方按规则发放。
- 密码只存哈希。被停用的账号不能登录，已有会话在下次核对时失效。
- 没有自助找回密码，由管理员重置。
- 公网注册和模型接口要一起考虑成本。启用 `PLATFORM_FALLBACK_USER_ID` 前必须配置 `REDIS_URL`，否则限流在每个进程里各算各的。

## 权限

| 角色 | 能做什么 |
| --- | --- |
| `USER` | 只能访问自己的内容 |
| `ADMIN` | 查看后台、处理普通用户和订单 |
| `SUPER_ADMIN` | 另可调整角色、积分和系统配置 |

`ADMIN_EMAILS` 里的邮箱首次访问后台时获得超级管理员，之后以数据库为准。没有权限时返回 404，不暴露后台存在。规则在 `lib/admin.ts` 和 `lib/admin-users.ts`。

## 后台页面

| 页面 | 内容 |
| --- | --- |
| `/admin` | 用户、生成、收入趋势 |
| `/admin/users` | 搜索、停用、重置密码、调整积分 |
| `/admin/orders` | 订单、手工标记已支付、退款 |
| `/admin/credits` | 积分流水和汇总 |
| `/admin/ops` | 服务状态、卡住的任务、手动清理 |
| `/admin/settings` | 单价、赠送积分、功能开关 |
| `/admin/audit` | 操作记录 |
| `/admin/writing-skills` | 写作模板，见创作 Agent 文档 |

涉及钱、积分、角色、密码和配置的操作都写入 `AdminAuditLog`，和业务改动在同一事务。

## 系统配置

`SystemConfig` 存覆盖值，没有记录时用代码默认值，缓存 60 秒。除单价外还有三个一致性开关：`CLOSED_LOOP_CHARACTER_BIBLE` 默认开，`CLOSED_LOOP_STORYBOARD` 和 `CLOSED_LOOP_VIDEO_COHERENCE` 默认关，打开后会增加模型调用。

## 内容安全

默认用本地关键词检查，剧情叙述使用较宽的词表。配置阿里云或腾讯云密钥后会调用对应的审核服务。选哪家、什么结果需要人工复核，尚未决定。

## 后台页面的写法

- 左侧导航用日常说法：总览、用户、订单、积分流水、账单核对、写作方法、积分和价格、服务器、操作记录。手机上导航排成三列，九项都能直接看到。
- 手机上列表的每一行显示成一张卡片，每格写明列名，不用左右拖动。
- 任务类型、状态和操作名称统一从 `admin/labels.ts` 取中文。查不到时显示原值，方便排查。

## 接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/auth/[...nextauth]`、`/api/auth/register` | GET POST、POST | 登录、注册 |
| `/api/user` | GET | 当前用户 |
| `/api/admin/dashboard`、`/api/admin/metrics` | GET | 总览、生成指标 |
| `/api/admin/users`、`/api/admin/users/[id]` | GET、GET PATCH | 用户 |
| `/api/admin/users/[id]/credits`、`/api/admin/users/[id]/reset-password` | POST | 调积分、重置密码 |
| `/api/admin/orders`、`/api/admin/orders/[id]` | GET | 订单 |
| `/api/admin/orders/[id]/mark-paid`、`/api/admin/orders/[id]/refund` | POST | 标记已支付、退款 |
| `/api/admin/credit-transactions`、`/api/admin/credit-transactions/summary` | GET | 积分流水 |
| `/api/admin/billing` | GET POST | 积分与供应商账单对账，见 [09](09-credits-payment.md) |
| `/api/admin/system-config` | GET PUT | 系统配置 |
| `/api/admin/audit-logs` | GET | 审计记录 |
| `/api/admin/ops/status`、`/api/admin/ops/cleanup`、`/api/admin/ops/zombies/[taskId]/fail` | GET、POST、POST | 运维 |
| `/api/admin/cleanup` | POST | 定时清理，见 [13](13-deploy-ops.md) |
