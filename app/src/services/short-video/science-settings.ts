import {
  readFile,
  writeFile,
  rename,
  open,
  unlink,
  mkdir,
} from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { AutomationConfigZ } from "@/lib/short-video/automation";
import { stableHash } from "@/lib/short-video/hash";
import { invariant } from "@/lib/short-video/errors";
import { configState } from "./plans";
import { snapshotSkills } from "./skills";
import { ownedAccount } from "./accounts";

export async function readScienceSettings(
  userId: string,
  root = "/var/lib/ai-comic-science-daily"
) {
  const raw = JSON.parse(
    await readFile(path.join(root, "profile.json"), "utf8")
  );
  invariant(raw.userId === userId, 404, "NOT_FOUND", "科普日更不存在");
  const config = raw.workflow
    ? AutomationConfigZ.parse(raw.workflow)
    : AutomationConfigZ.parse({
        name: "生活物理科普定时任务1",
        contentType: "LIFE_PHYSICS",
        sourcePlatforms: ["XIAOHONGSHU"],
        targetPlatform: "XIAOHONGSHU",
        runAt: raw.runAt,
        timeZone: raw.timeZone,
        videosPerDay: 3,
        query:
          "研究小红书近期生活物理科普视频，比较可见互动与受众问题，查证原理后原创动画讲解",
        excludeKeywords: [],
        style: "DAILY",
        windowDays: 3,
        dailyMaxCredits: 100,
        llmConfigId: raw.llmConfigId,
        videoConfigId: null,
        ttsConfigId: null,
        searchConfigId: null,
        renderMode: "motion",
        ttsEnabled: false,
        publishMode: "PACKAGE",
        allowPaidCalls: raw.allowPaidCalls === true,
      });
  return { version: stableHash(raw), config };
}

export const ScienceSettingsZ = z
  .object({
    expectedVersion: z.string().length(64),
    config: AutomationConfigZ,
  })
  .strict();
export async function saveScienceSettings(
  userId: string,
  raw: unknown,
  options: {
    root?: string;
    running?: () => Promise<boolean>;
  } = {}
) {
  const input = ScienceSettingsZ.parse(raw);
  invariant(
    input.config.contentType === "LIFE_PHYSICS",
    422,
    "SCIENCE_TYPE_REQUIRED",
    "现有科普日更仅支持生活物理，请另建抽象短剧任务"
  );
  const root = options.root || "/var/lib/ai-comic-science-daily";
  const file = path.join(root, "profile.json");
  const read = async () =>
    z
      .object({ userId: z.string(), runAt: z.string(), timeZone: z.string() })
      .passthrough()
      .parse(JSON.parse(await readFile(file, "utf8")));
  const profile = await read();
  invariant(profile.userId === userId, 404, "NOT_FOUND", "科普日更不存在");
  invariant(
    stableHash(profile) === input.expectedVersion,
    409,
    "SCIENCE_SETTINGS_CHANGED",
    "设置已在别处更新，请刷新后重新修改"
  );
  invariant(
    profile.runAt === input.config.runAt &&
      profile.timeZone === input.config.timeZone,
    422,
    "SCIENCE_SYSTEM_SCHEDULE",
    "现有日更使用系统定时器；更改制作时间请新建自定义任务"
  );
  invariant(
    !options.running || !(await options.running()),
    409,
    "SCIENCE_RUNNING",
    "现有日更正在制作，请等待本批结束后保存；输入内容已保留"
  );
  await configState(userId, { LLM: input.config.llmConfigId });
  if (input.config.searchConfigId) {
    const { searchConfig } = await import("./hot-discovery/store");
    await searchConfig(userId, input.config.searchConfigId);
  }
  if (input.config.deliveryMode !== "PACKAGE") {
    const account = await ownedAccount(userId, input.config.accountId!);
    invariant(
      !account.disabledAt && account.platform === input.config.targetPlatform,
      409,
      "INVALID_TARGET_ACCOUNT",
      "请选择目标平台可用的发布账号"
    );
  }
  const skills = await snapshotSkills(
    prisma,
    userId,
    input.config.scienceSkills
  );
  let lock;
  try {
    lock = await open(path.join(root, "settings.lock"), "wx", 0o600);
  } catch (error) {
    if (
      ["EROFS", "EACCES", "EPERM"].includes(
        (error as NodeJS.ErrnoException).code || ""
      )
    )
      invariant(
        false,
        503,
        "SCIENCE_SETTINGS_READ_ONLY",
        "科普设置目录暂不可写，请管理员为现有科普状态目录配置写入权限后重试；输入内容已保留"
      );
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    invariant(
      false,
      409,
      "SCIENCE_SETTINGS_BUSY",
      "另一项设置正在保存，请稍后重试"
    );
  }
  try {
    invariant(
      stableHash(await read()) === input.expectedVersion,
      409,
      "SCIENCE_SETTINGS_CHANGED",
      "设置已更新，请刷新后重试"
    );
    const historyDirectory = path.join(root, "settings-history");
    await mkdir(historyDirectory, { recursive: true, mode: 0o700 });
    try {
      await writeFile(
        path.join(historyDirectory, `${input.expectedVersion}.json`),
        JSON.stringify(profile, null, 2) + "\n",
        { flag: "wx", mode: 0o600 }
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const updated = {
      ...profile,
      llmConfigId: input.config.llmConfigId,
      allowPaidCalls: input.config.allowPaidCalls,
      workflow: input.config,
      ...(skills.length
        ? { skillSnapshot: skills }
        : { skillSnapshot: undefined }),
    };
    const temporary = path.join(root, `profile-${crypto.randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(updated, null, 2) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
      await rename(temporary, file);
    } finally {
      await unlink(temporary).catch(() => {});
    }
    return { saved: true, version: stableHash(await read()) };
  } finally {
    await lock.close();
    await unlink(path.join(root, "settings.lock"));
  }
}
