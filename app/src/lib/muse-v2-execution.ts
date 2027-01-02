import {
  compileMuseV2Card,
  type MuseV2CardOptions,
} from "./muse-v2-card-adapter";
import type { VideoBoardCard } from "./video-board";
import type { compileVideoBoardCardPrompt } from "./video-board-shot-mentions";
import { MUSE_MAX_SECONDS } from "./muse2api-settings";
import { museShotLines, museUnitMaxSeconds } from "./muse-task-planner";

type Compiled = ReturnType<typeof compileVideoBoardCardPrompt>;
// 报价时冻结独立来源。旧任务无此字段，继续使用原编译器复算。
export type MusePilotEvidence = {
  scriptDialogueByShot: NonNullable<MuseV2CardOptions["scriptDialogueByShot"]>;
  sheetMediaIds: string[];
};
export function compilePilotExecution(
  card: VideoBoardCard,
  compiled: Compiled,
  evidence: MusePilotEvidence
) {
  const result = compileMuseV2Card(card, {
    preview: true,
    scriptDialogueByShot: evidence.scriptDialogueByShot,
    verifiedSheetMediaIds: new Set(evidence.sheetMediaIds),
  });
  if (!result?.formalEligible) return { result };
  if (result.tasks.length !== card.shotSources?.length)
    throw Error("请先确认拆镜方案");
  // 连续模式的 4 秒下限作用于整个请求，不应给每个子镜强加 4 秒。
  const seconds = Math.max(
    card.duration,
    Math.ceil(
      result.tasks.reduce((total, t) => total + t.generationDuration, 0) / 1000
    )
  );
  if (seconds > MUSE_MAX_SECONDS) throw Error("连续任务时长超出通道范围");
  if (
    compiled.compilerVersion !== "video-board-muse-v6" ||
    card.direction?.shots.some(
      (s) => s.continuityPlan?.audioMode === "post_dub"
    )
  )
    return { result, seconds };
  if (card.promptEdited)
    return { result, seconds, submissionPrompt: compiled.submissionPrompt };
  if (card.generationPlan?.shootingUnit) {
    if (seconds > museUnitMaxSeconds(card))
      throw Error("表演需要拆分后才能拍摄");
    return { result, seconds, submissionPrompt: compiled.submissionPrompt };
  }
  const slots = compiled.referenceManifest
    .map((ref) => "@Image" + ref.slot + " " + ref.name)
    .join("，");
  const notes = compiled.submissionPrompt
    .slice(compiled.compiledPrompt.length)
    .trim();
  let cursor = 0;
  const prompts = result.tasks.map((task, i) => {
    const shot = card.direction!.shots[i];
    const start = cursor;
    cursor += task.generationDuration;
    const timing = museShotLines(shot, task.shotIds[0]).map(
      (line) =>
        "对白 " +
        (line.startMs + start) / 1000 +
        "–" +
        (line.endMs + start) / 1000 +
        " 秒"
    );
    return [
      `第${i + 1}镜 ${start / 1000}–${cursor / 1000} 秒`,
      ...timing,
      task.prompt,
    ].join("\n");
  });
  const submissionPrompt = [
    "真人实拍，保留原生音轨。每句台词只说一次，不加字幕，不复刻分栏。",
    slots,
    ...prompts,
    seconds * 1000 > cursor && "余时保持末镜落点，不重复动作和台词。",
    notes,
  ]
    .filter(Boolean)
    .join("\n");
  return { result, seconds, submissionPrompt };
}
