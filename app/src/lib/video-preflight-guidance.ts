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

/** 写法提醒不拦提交，只列前三条，其余到画板预检里看。 */
export function wordingText(cards: VideoCompositionPreflight["cards"] = []) {
  const notes = cards.flatMap((card) =>
    (card.wordingNotes ?? []).map((note) => `${card.title}：${note}`)
  );
  if (!notes.length) return "";
  return [
    `\n有 ${notes.length} 条写法提醒，不影响提交：`,
    ...notes.slice(0, 3),
    ...(notes.length > 3 ? ["其余在视频画板的预检里查看。"] : []),
  ].join("\n");
}

/**
 * 将视频预检的首个阻断整理成作者可执行的下一步，避免只显示一条字段错误。
 * 这里只提供建议，不替作者填写导演状态，也不代表已经提交视频。
 */
export function videoPreflightGuidance(
  episode: number,
  preflight: Pick<VideoCompositionPreflight, "blockers" | "summary"> &
    Partial<Pick<VideoCompositionPreflight, "cards">>
) {
  const first = preflight.blockers[0];
  if (!first)
    return (
      `第 ${episode} 集可以提交 ${preflight.summary.shots} 镜视频，等待费用确认。` +
      wordingText(preflight.cards)
    );

  const firstShotBlockers = preflight.blockers.filter(
    (blocker) => blocker.shotId === first.shotId
  );
  const details = [
    ...new Set(
      firstShotBlockers.map((blocker) => blockerDetail(blocker.message))
    ),
  ].slice(0, 6);
  const label = shotLabel(first.message) ?? "首个阻断镜头";
  const outfits = [
    ...new Set(
      preflight.blockers
        .filter((b) => /固定服装|服装参考/u.test(b.message))
        .map((b) => blockerDetail(b.message).split("：").at(-1))
    ),
  ];
  if (
    outfits.length &&
    firstShotBlockers.some((b) => /固定服装|服装参考/u.test(b.message))
  )
    return `第 ${episode} 集尚未提交。我已核对当前范围的定妆图，以下服装仍无法确定。
${outfits.join("。")}。请在对话里告诉我沿用哪套造型，或让我先核算补图费用。本轮不会提交视频或扣费。`;
  const remainingShots = Math.max(
    0,
    uniqueShotIds(preflight.blockers).size - 1
  );
  const remaining = remainingShots
    ? `其余 ${remainingShots} 个镜头将一起复查。`
    : "";
  return [
    `第 ${episode} 集尚未提交。先处理 ${label}。`,
    details.length ? details.join("、") + "。" : "请先核对这个镜头。",
    directorRepairQuestion(episode, preflight)
      ? "我可以先生成导演修复候选，在对话中展示差异，采用后一起复查。"
      : "可以在对话里告诉我需要调整的内容，或让我重新核对。",
    remaining,
    "本轮不会提交视频或扣费。",
  ]
    .filter(Boolean)
    .join(" ")
    .concat(wordingText(preflight.cards));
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
      "我先在这里说明修改要求",
    ],
  };
}
