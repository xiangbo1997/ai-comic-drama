import { z } from "zod";
import { SocialPlatformZ, TimeZoneZ, VersionZ } from "./contracts";
import { SkillSelectionZ } from "./skills";

export const SCIENCE_CATEGORIES = {
  ALL: "生活物理综合",
  KITCHEN: "厨房与食物",
  MATERIALS: "衣物与材料",
  SOUND: "声音与耳机",
  OPTICS: "光学与屏幕",
  APPLIANCES: "电器与电磁",
  BALANCE: "运动与平衡",
  WEATHER: "出行与天气",
} as const;
export const PLATFORM_LABELS = {
  DOUYIN: "抖音",
  XIAOHONGSHU: "小红书",
  KUAISHOU: "快手",
} as const;
const id = z.string().min(1).max(100);
export const ClockTimeZ = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "请输入有效的每日时刻");
export const AutomationConfigZ = z
  .object({
    name: z.string().trim().min(1).max(80),
    contentType: z.enum(["ABSTRACT", "LIFE_PHYSICS"]).default("ABSTRACT"),
    scienceCategory: z
      .enum(
        Object.keys(SCIENCE_CATEGORIES) as [
          keyof typeof SCIENCE_CATEGORIES,
          ...Array<keyof typeof SCIENCE_CATEGORIES>,
        ]
      )
      .default("ALL"),
    sourcePlatforms: z
      .array(SocialPlatformZ)
      .min(1)
      .max(3)
      .refine((v) => new Set(v).size === v.length, "请勿重复选择来源平台")
      .default(["DOUYIN"]),
    scienceSkills: SkillSelectionZ.default([]),
    targetPlatform: SocialPlatformZ.default("DOUYIN"),
    deliveryMode: z.enum(["PACKAGE", "REVIEW", "AUTO"]).default("PACKAGE"),
    timeZone: TimeZoneZ,
    runAt: ClockTimeZ,
    publishAt: ClockTimeZ.default("20:00"),
    videosPerDay: z.number().int().min(1).max(5),
    query: z.string().trim().min(1).max(500),
    excludeKeywords: z.array(z.string().trim().min(1).max(80)).max(20),
    style: z.enum(["XIANXIA", "ANIMALS", "DAILY"]),
    windowDays: z.number().int().min(1).max(7),
    dailyMaxCredits: z.number().int().min(1).max(100000),
    llmConfigId: id,
    imageConfigId: z.string().max(100).default(""),
    videoConfigId: id.nullable(),
    ttsConfigId: id.nullable(),
    searchConfigId: id.nullable(),
    templateId: z.string().max(100).default(""),
    renderMode: z.enum(["video", "motion"]),
    ttsEnabled: z.boolean(),
    accountId: id.nullable().default(null),
    // 兼容旧任务快照；每日流程统一以下载包结束，不再排期投稿。
    publishMode: z
      .enum(["PACKAGE", "REVIEW", "AUTO"])
      .transform(() => "PACKAGE" as const),
    allowPaidCalls: z.boolean(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (v.contentType === "LIFE_PHYSICS") {
      if (v.videosPerDay !== 3)
        fail("生活物理当前每批审核3题，质量不足时不凑数");
    } else if (!v.imageConfigId || !v.templateId)
      fail("请选择图片模型和创作模板");
    if (v.deliveryMode !== "PACKAGE" && !v.accountId)
      fail("请选择目标平台的发布账号");
    if (
      v.contentType !== "LIFE_PHYSICS" &&
      v.renderMode === "video" &&
      !v.videoConfigId
    )
      fail("视频模式请选择视频模型");
    if (v.contentType !== "LIFE_PHYSICS" && v.ttsEnabled && !v.ttsConfigId)
      fail("配音开启时请选择语音模型");
  });
export type AutomationConfig = z.infer<typeof AutomationConfigZ>;
export const AutomationCreateZ = z
  .object({ requestId: z.uuid(), config: AutomationConfigZ })
  .strict();
export const AutomationUpdateZ = VersionZ.extend({
  config: AutomationConfigZ,
}).strict();
export const AutomationActionZ = VersionZ.extend({
  action: z.enum(["enable", "pause", "run_now"]),
}).strict();
export const automationEnabled = () =>
  process.env.SHORT_VIDEO_AUTOMATION_ENABLED === "true";

const formatters = new Map<string, Intl.DateTimeFormat>();
function wall(date: Date, timeZone: string) {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    if (formatters.size >= 100) formatters.clear();
    formatters.set(timeZone, formatter);
  }
  const p = Object.fromEntries(
    formatter.formatToParts(date).map((x) => [x.type, x.value])
  );
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
  };
}
export const localDay = (date: Date, zone: string) => wall(date, zone).day;
export function dailyTime(
  day: string,
  time: string,
  zone: string
): Date | null {
  const target = Date.parse(`${day}T${time}:00Z`);
  // 从相邻日期采样偏移，兼容半小时偏移与夏令时；不存在的本地时刻不擅自平移。
  const candidates = new Set<number>();
  for (const delta of [-36, -12, 0, 12, 36]) {
    const sample = new Date(target + delta * 3600000);
    const p = wall(sample, zone);
    const offset = Date.parse(`${p.day}T${p.time}:00Z`) - sample.getTime();
    candidates.add(target - offset);
  }
  for (const ms of [...candidates].sort((a, b) => a - b)) {
    const p = wall(new Date(ms), zone);
    if (p.day === day && p.time === time) return new Date(ms);
  }
  return null;
}
export function nextDailyTime(now: Date, time: string, zone: string): Date {
  const today = localDay(now, zone);
  for (let d = 0; d < 4; d++) {
    const day = new Date(Date.parse(`${today}T12:00:00Z`) + d * 86400000)
      .toISOString()
      .slice(0, 10);
    const candidate = dailyTime(day, time, zone);
    if (candidate && candidate > now) return candidate;
  }
  throw new Error("无法计算下一次每日执行时间");
}
