/** 后台各页共用的中文说法。查不到时显示原值，方便排查。 */

const TASK_TYPES: Record<string, string> = {
  SCRIPT_PARSE: "文字处理",
  IMAGE_GENERATE: "图片",
  VIDEO_GENERATE: "视频",
  AUDIO_GENERATE: "配音",
  EXPORT: "成片导出",
};

const STATUSES: Record<string, string> = {
  PENDING: "等待中",
  RUNNING: "进行中",
  PROCESSING: "进行中",
  PAUSED: "已暂停",
  COMPLETED: "已完成",
  FAILED: "失败",
  CANCELLED: "已取消",
};

/** 与各处 writeAudit 写入的动作名一一对应 */
export const ACTION_LABELS: Record<string, string> = {
  "user.ban": "停用账号",
  "user.unban": "恢复账号",
  "user.role.update": "改角色",
  "user.password.reset": "重置密码",
  "user.credits.grant": "发放积分",
  "user.credits.deduct": "扣减积分",
  "order.mark_paid": "订单标为已付款",
  "order.refund": "订单退款",
  "system_config.update": "改积分和价格",
  "billing.record": "登记供应商账单",
  "billing.close": "核对账单结果",
  "billing.requery": "查询原任务",
  "ops.cleanup": "清理旧数据",
  "ops.task.fail": "结束卡住的任务",
  "bootstrap.promote": "设为第一位管理员",
};

export const taskTypeLabel = (type: string) => TASK_TYPES[type] ?? type;
export const statusLabel = (status: string) => STATUSES[status] ?? status;
export const actionLabel = (action: string) => ACTION_LABELS[action] ?? action;

/** 积分流水的类型；与服务端 TRANSACTION_TYPES 白名单一一对应 */
export const TYPE_LABELS: Record<string, string> = {
  PAYMENT: "充值到账",
  SUBSCRIPTION: "订阅发放",
  CHECKIN: "签到奖励",
  INVITE: "邀请奖励",
  ADMIN_GRANT: "管理员发放",
  REFUND: "退款返还",
  GENERATE_IMAGE: "图像生成",
  GENERATE_VIDEO: "视频生成",
  GENERATE_TTS: "语音合成",
  GENERATE_REFERENCE: "参考图生成",
  GENERATE_SCRIPT: "剧本解析",
  ADMIN_DEDUCT: "管理员扣减",
};

export const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: "待支付",
  PAID: "已支付",
  CANCELLED: "已取消",
  REFUNDED: "已退款",
  EXPIRED: "已过期",
};
