import { prisma } from "@/lib/prisma";
import { WritingHttpError } from "../../screenplay/errors";

// 只查当前连接可见的表。迁移尚未批准时停用相应队列，补齐后下一轮自动恢复。
export async function readReviewStorage() {
  const [row] = await prisma.$queryRaw<{ quality: boolean; voice: boolean }[]>`
    SELECT to_regclass('"VideoQualityReview"') IS NOT NULL AS quality,
      (to_regclass('"VideoBoardVoiceJob"') IS NOT NULL AND
       to_regclass('"VideoBoardVoiceLine"') IS NOT NULL) AS voice`;
  return row;
}

export async function requireReviewStorage(kind: "voice" | "quality") {
  if (!(await readReviewStorage())[kind])
    throw new WritingHttpError(
      (kind === "voice" ? "配音" : "审片") +
        "服务尚未完成数据库升级，请联系管理员完成迁移。原片和已提交的任务均已保留。",
      503
    );
}
