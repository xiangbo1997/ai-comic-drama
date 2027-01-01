import type { VideoEditClip } from "./video-edit";
import type { VideoAuditReport } from "@/services/creation-video-audit";
import {
  routeQuality,
  audioIssue,
  type ObservedShot,
  type QualityPlan,
} from "./video-quality-shots";
export const reviewFields = [
  {
    key: "picture",
    title: "画质与场景",
    weight: 20,
    tip: "核对焦点、清晰度、光线与背景",
  },
  {
    key: "identity",
    title: "人物一致性",
    weight: 15,
    tip: "按定妆图保持年龄、脸型、衣襟与发型",
  },
  {
    key: "action",
    title: "动作与道具",
    weight: 15,
    tip: "动作有起落，接续上镜持物手和朝向",
  },
  {
    key: "camera",
    title: "镜头语言",
    weight: 15,
    tip: "保持轴线、构图和终幅，按切点停推",
  },
  {
    key: "acting",
    title: "表演与口型",
    weight: 15,
    tip: "动作由台词触发，听者看向发声对象，不跟读",
  },
  {
    key: "sound",
    title: "声轨与字幕",
    weight: 10,
    tip: "逐句核对发声时间、漏词、音量与字幕遮挡",
  },
  {
    key: "story",
    title: "剧情节奏",
    weight: 10,
    tip: "保住揭示词、动作落点和听后反应",
  },
] as const;
export type HumanCheck = { key: string; pass: boolean };
export type QualityDecision = {
  checks: HumanCheck[];
  note: string;
  atMs: number;
  score: number;
  approved: boolean;
  decidedAt: string;
  /** 导演按作者同意自动采用，或作者看完直接选用，都没有逐项评分。 */
  by?: "director" | "author";
  doubt?: string;
  /** P2 逐镜实测副本。旧审核记录没有此字段，仍可读取。 */
  reviewerId?: string;
  shots?: ObservedShot[];
};
export function qualityScore(checks: HumanCheck[]) {
  if (checks.length !== reviewFields.length) return null;
  let sum = 0;
  for (const field of reviewFields) {
    const match = checks.find((c) => c.key === field.key);
    if (!match) return null;
    if (match.pass) sum += field.weight;
  }
  return sum;
}
export type VideoQualityReport = VideoAuditReport & {
  plan?: QualityPlan;
  sampledAtMs?: number[];
  wouldApprove?: boolean;
  reusedReview?: string;
  directorReview?: import("./director-audit").FrameReview;
};
export type QualityReview = {
  id: string;
  targetId: string;
  kind: "candidate" | "import";
  status: "queued" | "running" | "completed" | "failed";
  contentHash: string;
  inputHash: string;
  createdAt: string;
  report: VideoQualityReport | null;
  decision: QualityDecision | null;
  error: string | null;
};
export type QualityData = {
  sourceIssue?: string;
  changedShots?: string[];
  evidence?: import("./video-board").EpisodeBoardSource["evidence"];
  reviews: QualityReview[];
  timelineVersion: number;
  clips: { clipId: string; resultId?: string; cardId?: string }[];
  undo?: string;
};
export function replaceQualityClip(
  previous: VideoEditClip,
  candidate: VideoEditClip
): VideoEditClip {
  if (
    !previous.cardId ||
    previous.cardId !== candidate.cardId ||
    !previous.resultId ||
    !candidate.resultId
  )
    throw Error("只能原位替换同一卡片的候选");
  if (previous.endMs > candidate.sourceDurationMs)
    throw Error("候选时长短于原裁点，请先在剪辑中调整出点");
  // 保留出现位置和相邻转场的 sceneId。媒体寻址与版本跟随新候选。
  return {
    ...previous,
    resultId: candidate.resultId,
    videoUrl: candidate.videoUrl,
    inputVersion: candidate.inputVersion,
    sourceVersion: candidate.sourceVersion,
    sourceDurationMs: candidate.sourceDurationMs,
    hasEmbeddedAudio: candidate.hasEmbeddedAudio,
  };
}
export function repairGuidance(
  findings: {
    code: string;
    suggestion: string;
    startMs: number;
    endMs: number;
  }[]
) {
  if (!findings.length) return "";
  const tips: Record<string, string> = {
    FREEZE: "维持连贯的呼吸、视线与有动机的动作，完成后自然停住",
    BLACK: "保持主体受光和背景曝光连续，首尾保留可剪画面",
    DURATION_LONG: "把关键动作与每句对白全部安排在计划时长内，尾部留出反应",
    DURATION_SHORT: "完成最后一个动作和对白，尾部保留一拍",
    MISSING_AUDIO: "按指定说话者完整发声，画外音保持在画外",
    SILENT_AUDIO: "按对白时序清楚发声，保留自然底声",
  };
  return [
    "本次仅修复当前片段。保持原对白、角色造型、道具持有与上下镜衔接。",
    ...findings
      .slice(0, 8)
      .map(
        (f) =>
          "原片 " +
          (f.startMs / 1000).toFixed(2) +
          "–" +
          (f.endMs / 1000).toFixed(2) +
          " 秒，" +
          (tips[f.code] || f.suggestion)
      ),
  ].join("\n");
}
export function qualityGuidance(review: QualityReview) {
  const d = review.decision;
  // 提交与事务内复核共用此入口。多镜问题只能走指定镜号的返工流程。
  if (routeQuality(review) !== "repair") return "";
  return repairGuidance([
    ...(d?.shots ?? []).flatMap((shot) =>
      shot.checks
        .filter((check) => !check.pass && !audioIssue(check.key))
        .map((check) => ({
          code: check.key,
          startMs: shot.startMs,
          endMs: shot.endMs,
          suggestion: shotCheckSuggestion(check.key),
        }))
    ),
    ...(d?.checks
      .filter((c) => !c.pass && !audioIssue(c.key))
      .map((c) => ({
        code: c.key,
        startMs: d.atMs,
        endMs: d.atMs,
        suggestion:
          (reviewFields.find((f) => f.key === c.key)?.tip ??
            shotCheckSuggestion(c.key)) +
          "。" +
          d.note,
      })) ?? []),
    ...(review.report?.findings.filter((f) => !audioIssue(f.code)) ?? []),
  ]);
}

function shotCheckSuggestion(key: string) {
  const tips: Record<string, string> = {
    identity: "保持人物身份、脸型与参考图一致",
    face: "保持人物脸型与身份参考一致",
    position: "保持人物在场景中的方位、视线及轴线",
    costume: "保持服装、发型和妆造连续",
    location: "保持场景锚点、人物站位和轴线连续",
    acting: "拆出当前镜的动作并保留自然起止状态",
    hands: "修复手部姿态和道具持有手，保留交接前后状态",
    prop: "保持道具的初始持有人、位置与最终状态",
    continuity: "继承上一镜结束状态并核对下一镜起始状态",
  };
  return tips[key] ?? "按导演镜头任务重新核对当前片段";
}
export function reviewBlocked(report: VideoAuditReport) {
  return (
    !Number.isFinite(report.duration) ||
    report.duration <= 0 ||
    report.issues.length > 0 ||
    report.metrics?.dialogueCheck === "missing_or_silent" ||
    report.findings.some((f) => f.severity === "P0" || f.severity === "P1") ||
    report.metrics?.decodeStatus !== "passed" ||
    report.metrics.visualCheck !== "sampled"
  );
}
