import { z } from "zod";
import { TimeZoneZ, VersionZ } from "./contracts";
const id = z.string().min(1).max(100);
export const ClockTimeZ = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "请输入有效的每日时刻");
export const AutomationConfigZ = z
  .object({
    name: z.string().trim().min(1).max(80),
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
    imageConfigId: id,
    videoConfigId: id.nullable(),
    ttsConfigId: id.nullable(),
    searchConfigId: id.nullable(),
    templateId: id,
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
    if (v.renderMode === "video" && !v.videoConfigId)
      fail("视频模式请选择视频模型");
    if (v.ttsEnabled && !v.ttsConfigId) fail("配音开启时请选择语音模型");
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
