# 09 积分、支付与会员

## 用户能做什么

在 `/credits` 查看余额、流水和会员状态，签到、邀请好友、购买积分包或会员。

| 能力 | 状态 |
| --- | --- |
| 积分扣费、退回、流水 | 已实现 |
| 微信、支付宝、Stripe 支付 | 已实现，需配置商户参数后用真实小额订单核对 |
| 会员状态、到期处理 | 已实现，见下文 |
| 自动续费 | 未实现，当前会员是一次性购买，不会自动扣款 |
| 渠道退款 | 部分实现，后台只对齐系统内账目，钱要在支付平台人工退 |

## 扣费规则

所有增减都经过 `lib/credits.ts`，在同一事务里改余额并写 `CreditTransaction`。`(type, source, sourceId)` 有唯一约束，重复执行不会重复扣或发。禁止直接改 `User.credits`。

| 环节 | 扣费时间 | 失败 |
| --- | --- | --- |
| 逐镜图片、视频、配音、旧流程 | 成功后扣 | 不扣 |
| 视频画板 | 提交时扣 | 明确失败退回，结果不明先保留 |
| 资产生图 | 计划确认时预留，成功后结算 | 未用部分释放 |

积分只代表平台内的消耗。使用自己密钥时，服务商账单另算。

默认单价来自 `lib/system-config.ts`，后台可改，缓存 60 秒。

| 项目 | 积分 |
| --- | --- |
| 注册、每日签到、邀请 | 发放 300、5、50 |
| 普通图片、带参考图片 | 1、3 |
| 三视图每张、宫格图、场景参考板 | 3、5、1 |
| 场景分析、角色描述 | 1、1 |
| 剧本解析 | 每 1000 字 1，最少 2 |
| 配音 | 每 100 字 2 |
| 视频 5、10、15 秒 | 10、20、30 |

具体模型可以用 `modelConfig` 覆盖视频单价。

## 商品

| 商品 | 价格 | 积分 |
| --- | --- | --- |
| 体验包 | ¥9.9 | 100 |
| 基础包 | ¥49 | 600 |
| 专业包 | ¥199 | 3000 |
| 月度会员 | ¥99 | 1500，有效期一个月 |
| 年度会员 | ¥999 | 20000，有效期一年 |

会员积分在支付成功时一次发放，之后不按月补发。

## 订单

```mermaid
stateDiagram-v2
  [*] --> PENDING: 下单
  PENDING --> PAID: 验签和金额核对通过
  PENDING --> CANCELLED: 用户取消
  PENDING --> EXPIRED: 24 小时未支付
  PAID --> REFUNDED: 后台退款
```

回调先验签，再核对金额和订单号，然后条件更新 `PENDING` 到 `PAID`，抢到的那一次发放积分。发放失败会退回 `PENDING`，等支付平台重试。

## 会员周期

- 支付成功后建立一条 `Subscription`，写明起止时间，并把编号记在订单的 `subscriptionId`。
- 读取时以到期时间为准。到期时间已过的会员立即显示“已到期”，不依赖定时任务。
- 每小时清理把到期的 `ACTIVE` 改为 `EXPIRED`，后台统计和筛选因此准确。
- 订单退款时，对应会员改为 `CANCELLED`，页面不再显示有效。
- 到期只影响会员状态。已经发放的积分不会扣回，也没有功能会因到期被关闭。
- 到期前 7 天页面提示剩余天数和续费入口。
- 会员期内再次购买时，新周期从购买当天算起，和旧周期重叠。积分照常发放。页面以到期最晚的一条为准。

历史订单没有 `subscriptionId`，退款时按同一用户、同一套餐和同一到期时间匹配（履约时两处写入同一个值），匹配不到唯一一条就只退订单，并在审计备注里写明需要人工核对会员。

## 接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/user/credits`、`/api/user/credit-transactions` | GET | 余额、流水 |
| `/api/user/subscription` | GET | 当前会员状态、剩余天数 |
| `/api/user/checkin`、`/api/user/invite` | GET POST | 签到、邀请 |
| `/api/config/pricing` | GET | 页面显示的单价 |
| `/api/orders` | GET | 我的订单 |
| `/api/payment/create` | GET POST | 可用支付方式和商品、下单 |
| `/api/payment/order/[orderNo]` | GET DELETE | 查询、取消 |
| `/api/payment/callback/wechat`、`/api/payment/callback/alipay`、`/api/payment/callback/stripe` | POST | 支付回调 |

后台订单和积分接口见 [12](12-account-admin.md)。

## 代码

`lib/credits.ts`、`lib/orders.ts`、`lib/subscription.ts`、`lib/system-config.ts`、`services/payment.ts`、`services/credits-policy.ts`、`app/(dashboard)/credits/`。

## 验收

- 会员到期时间已过，清理任务还没运行，页面也显示“已到期”。
- 清理运行两次，结果相同。
- 会员订单退款后，会员状态为“已取消”，其他会员记录不变。
- 同一支付回调到达两次，只发一次积分，只建一条会员。
