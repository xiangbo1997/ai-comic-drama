import { ZipArchive } from "archiver";
import { PassThrough } from "node:stream";
import { prisma } from "@/lib/prisma";
import { formatSrt, type RenderPlan } from "@/lib/video-cue-sheet";
import { stableHash } from "@/lib/stable-hash";
import { WritingHttpError } from "./screenplay/errors";
import { readVideoExportManifest } from "./video-export-manifest";

export async function downloadExportPackage(
  userId: string,
  projectId: string,
  taskId: string,
  expected?: string
) {
  const manifest = await readVideoExportManifest(
    userId,
    projectId,
    taskId,
    true
  );
  if (
    manifest.status !== "ready_for_review" ||
    !manifest.renderPlanHash ||
    (expected && expected !== manifest.deliveryHash)
  ) {
    throw new WritingHttpError(
      "导出或复核状态已变化，请刷新交付记录并核对当前版本。",
      409
    );
  }
  const task = await prisma.generationTask.findFirst({
    where: { id: taskId, type: "EXPORT", projectId, status: "COMPLETED" },
    select: { output: true },
  });
  const plan = (task?.output as { renderPlan?: RenderPlan } | null)?.renderPlan;
  if (
    !plan ||
    plan.version !== 1 ||
    stableHash(plan) !== manifest.renderPlanHash
  )
    throw new WritingHttpError("本次音画记录缺失或不一致，请重新导出。", 409);

  // 附件只来自已完成任务，绝不从当前草稿补写历史字幕或曲目。
  const archive = new ZipArchive({ store: true });
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
  archive.on("error", (error) => stream.destroy(error));
  archive.pipe(stream);
  function add(name: string, value: unknown) {
    archive.append(JSON.stringify(value, null, 2), { name });
  }
  add("manifest.json", manifest);
  add("render-plan.json", plan);
  add("shots.json", plan.shots);
  add("audio.json", {
    music: plan.music,
    effects: plan.effects,
    speech: plan.shots.filter((s) => s.speechStartMs !== null),
  });
  if (plan.captions.length)
    archive.append("\uFEFF" + formatSrt(plan.captions), {
      name: "captions.srt",
    });
  archive.append(
    [
      "剪辑版本 " + manifest.timelineVersion,
      "时间单位为毫秒。镜头结束时间按扣除转场重叠后的切点计算。",
      plan.captions.length
        ? "SRT 使用合成时间轴，字幕样式请在剪辑软件中设置。"
        : "本次没有可导出的字幕文本。",
      "此包仅含制作资料。成片在导出结果中下载，剪映工程在导出设置内单独打包。",
      "技术检查完成，仍需人工复看画面、字幕及声音。",
    ].join("\n"),
    { name: "README.txt" }
  );
  const [buffer] = await Promise.all([done, archive.finalize()]);
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/zip",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition":
        'attachment; filename="episode-v' + manifest.timelineVersion + '.zip"',
    },
  });
}
