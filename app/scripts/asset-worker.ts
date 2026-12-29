import { runOneEpisodeList } from "../src/services/assets/episode-worker";
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { prisma } from "../src/lib/prisma";
import {
  ASSET_WORKER_VERSION,
  assetWorkerHeartbeat,
  assetsEnabled,
  runOneAssetJob,
} from "../src/services/assets/worker";
import { runOneStoryboardAnalysis } from "../src/services/assets/storyboard-analysis";
import { readReviewStorage } from "../src/services/director/reviewers/storage";
import { runOneVideoBoardGeneration } from "../src/services/video-board-generation";
import { runOneVideoBoardVoice } from "../src/services/video-board-voice";
import {
  queuePictureOnlyRechecks,
  runOneQualityReview,
} from "../src/services/video-quality";
import { readVideoBoardConcurrency } from "../src/lib/video-board-concurrency";
let pendingReview: Promise<boolean> | undefined;
let stopping = false;
let pendingBoardVoice: Promise<boolean> | undefined;
const pendingBoardVideos = new Set<Promise<boolean>>();
const videoSlots = readVideoBoardConcurrency(
  process.env.VIDEO_BOARD_CONCURRENCY,
  (message) =>
    console.warn(JSON.stringify({ event: "asset_worker_config", message }))
);
let pendingAnalysis: Promise<boolean> | undefined;
process.on("SIGTERM", () => {
  stopping = true;
});
process.on("SIGINT", () => {
  stopping = true;
});
async function main() {
  if (process.argv.includes("--self-check")) {
    console.log(
      JSON.stringify({
        ok: true,
        version: ASSET_WORKER_VERSION,
        enabled: assetsEnabled(),
        noSubmissions: true,
      })
    );
    return;
  }
  if (process.argv.includes("--check")) {
    await prisma.$queryRaw`SELECT 1`;
    await prisma.libraryAsset.count();
    await prisma.libraryAssetJob.count();
    const indexes = await prisma.$queryRaw<
      Array<{ indexdef: string }>
    >`SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND tablename='CreditTransaction' AND indexname='CreditTransaction_idempotency_key'`;
    const definition = indexes[0]?.indexdef ?? "";
    if (
      !definition.includes("CREATE UNIQUE INDEX") ||
      !definition.includes('"userId"') ||
      !definition.includes('"sourceId"') ||
      !definition.includes("WHERE") ||
      !definition.includes("REFUND")
    )
      throw new Error("退款幂等索引缺失或不符合合同，请先应用资产积分迁移");
    console.log(
      JSON.stringify({
        ok: true,
        ...(await assetWorkerHeartbeat()),
        videoSlots,
        reviewStorage: await readReviewStorage(),
        noSubmissions: true,
      })
    );
    return;
  }
  // 复核历史误报使用本地成片，不能影响正常生成和任务续查。
  await queuePictureOnlyRechecks().catch(() => {
    console.error(JSON.stringify({ event: "video_picture_recheck_error" }));
  });
  while (!stopping) {
    try {
      if (assetsEnabled() && !pendingAnalysis) {
        pendingAnalysis = runOneEpisodeList()
          .then((worked) => worked || runOneStoryboardAnalysis())
          .catch(() => {
            console.error(
              JSON.stringify({ event: "asset_storyboard_analysis_error" })
            );
            return false;
          })
          .finally(() => {
            pendingAnalysis = undefined;
          });
      }
      if (!pendingReview) {
        pendingReview = runOneQualityReview()
          .catch(() => {
            console.error(
              JSON.stringify({ event: "video_review_worker_error" })
            );
            return false;
          })
          .finally(() => {
            pendingReview = undefined;
          });
      }
      if (pendingBoardVideos.size < videoSlots) {
        const task = runOneVideoBoardGeneration()
          .catch(() => {
            console.error(
              JSON.stringify({ event: "video_board_worker_error" })
            );
            return false;
          })
          .finally(() => {
            pendingBoardVideos.delete(task);
          });
        pendingBoardVideos.add(task);
      }
      if (!pendingBoardVoice) {
        pendingBoardVoice = runOneVideoBoardVoice()
          .catch(() => {
            console.error(
              JSON.stringify({ event: "video_board_voice_worker_error" })
            );
            return false;
          })
          .finally(() => {
            pendingBoardVoice = undefined;
          });
      }
      const worked = assetsEnabled() ? await runOneAssetJob() : false;
      if (!worked) await new Promise((resolve) => setTimeout(resolve, 2000));
    } catch (error) {
      // 日志只记录错误类型，不记录私有提示词、API key或签名输出URL。
      console.error(
        JSON.stringify({
          event: "asset_worker_error",
          name: error instanceof Error ? error.name : "unknown",
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  await pendingReview;
  await pendingAnalysis;
  await Promise.all(pendingBoardVideos);
  await pendingBoardVoice;
}
main()
  .catch((error) => {
    console.error(
      JSON.stringify({
        event: "asset_worker_fatal",
        name: error instanceof Error ? error.name : "unknown",
      })
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(process.exitCode ?? 0);
  });
