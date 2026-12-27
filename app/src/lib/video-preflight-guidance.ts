import type {
  PreflightBlocker,
  VideoCompositionPreflight,
} from "./video-composition-preflight";
import type { CreationQuestion } from "./creation-choices";

function shotLabel(message: string) {
  return message.match(/(?:^| · )(\d+-\d+\/S\d+)(?=：| ·|$)/u)?.[1];
}

function blockerDetail(message: string) {
  return (message.split(" · ").at(-1)?.trim() || message.trim()).replace(
    /。+$/u,
    ""
  );
}

function uniqueShotIds(blockers: readonly PreflightBlocker[]) {
  return new Set(blockers.map((blocker) => blocker.shotId).filter(Boolean));
}

/**
 * 将视频预检的首个阻断整理成作者可执行的下一步，避免只显示一条字段错误。
 * 这里只提供建议，不替作者填写导演状态，也不代表已经提交视频。
 */
export function videoPreflightGuidance(
  episode: number,
  preflight: Pick<VideoCompositionPreflight, "blockers" | "summary">
) {
  const first = preflight.blockers[0];
  if (!first)
    return `第 ${episode} 集可以提交 ${preflight.summary.shots} 镜视频，等待费用确认。`;

  const firstShotBlockers = preflight.blockers.filter(
    (blocker) => blocker.shotId === first.shotId
  );
  const details = [
    ...new Set(
      firstShotBlockers.map((blocker) => blockerDetail(blocker.message))
    ),
  ].slice(0, 6);
  const label = shotLabel(first.message) ?? "首个阻断镜头";
  const remainingShots = Math.max(
    0,
    uniqueShotIds(preflight.blockers).size - 1
  );
  const remaining = remainingShots
    ? `其余 ${remainingShots} 个镜头会在当前镜头保存后依次显示。`
    : "";
  return [
    `第 ${episode} 集尚未提交。先处理 ${label}。`,
    details.length ? details.join("、") + "。" : "请先核对这个镜头。",
    directorRepairQuestion(episode, preflight)
      ? "可以打开本集视频画板手动补齐并保存，也可以选择下方入口，让创作 Agent 先生成导演修复候选。候选采用前会逐镜对照，保存后我会重新核对当前镜头范围。"
      : "请打开本集视频画板核对该项后继续。",
    remaining,
    "本轮不会提交视频或扣费。",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * 为可由导演层补齐的首个阻断提供候选入口。这里仅签发范围和修复类型，
 * 不代替主模型决定视线、构图或持物手，也不构成视频提交授权。
 */
export function directorRepairQuestion(
  episode: number,
  preflight: Pick<VideoCompositionPreflight, "blockers">
): CreationQuestion | undefined {
  const first = preflight.blockers[0];
  if (!first?.shotId) return;
  const blockers = preflight.blockers.filter(
    (item) => item.shotId === first.shotId
  );
  if (
    !blockers.some((item) =>
      /视线|朝向|姿态|空间锚点|画面方位|实物状态|持有或位置变化|持物手|焦距|焦段|景别|构图|机位/u.test(
        item.message
      )
    )
  )
    return;
  const original = shotLabel(first.message) ?? first.shotId;
  const match = original.match(/^(\d+-\d+)\/S\d+$/u);
  if (!match || !match[1].startsWith(episode + "-")) return;
  const sceneId = match[1];
  return {
    question: `第 ${episode} 集 ${original} 需要导演字段修复，是否先生成候选？`,
    options: [
      {
        label: "让创作 Agent 生成导演修复候选",
        recommended: true,
        revision: {
          episode,
          sceneIds: [sceneId],
          pilot: true,
          repair: "director_continuity",
        },
      },
      "我先打开画板手动核对",
    ],
  };
}
