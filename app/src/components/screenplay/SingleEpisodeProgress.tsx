import { WritingStopNotice } from "./WritingStopNotice";
import { Loader2, Download } from "lucide-react";
import { scriptStatus } from "@/lib/screenplay/contracts";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { WritingActionButton } from "./WritingActionButton";
import {
  WRITING_BUTTON,
  WRITING_PRIMARY,
  writingUrl,
  type WritingJobTarget,
} from "./writing-api";

const WRITING_STEPS = {
  idea: "故事需求",
  skeleton: "故事骨架",
  plan: "故事规划",
  outline: "大纲",
  beats: "节拍",
  script: "正文",
};

function currentAction(job: WritingJobTarget) {
  const target = WRITING_STEPS[job.artifactKind];
  switch (job.action) {
    case "final_review":
      return "正在终审剧本";
    case "review":
      return "正在审核" + target;
    case "revise":
      return "正在修订" + target;
    case "parse":
      return "正在解析" + target;
    case "polish":
      return "正在润色台词";
    case "analyze_requirements":
      return "正在完善创意";
    case "inspect_requirements":
      return "正在分析创意";
    default:
      return "正在写" + target;
  }
}

export function SingleEpisodeProgress({
  snapshot,
  stage,
  unitKey,
  saved,
  active,
  pending,
  blocked,
  taskBlocker,
  storyboardBlocker,
  openingStoryboard,
  onStoryboard,
  onRead,
  onWrite,
  onPause,
  pausing,
  onAdvanced,
  needsStory,
  storyReviewed,
}: {
  snapshot: WritingSnapshot;
  stage: number;
  unitKey: string;
  saved: boolean;
  active: WritingJobTarget | null;
  pending: boolean;
  blocked?: string;
  taskBlocker?: string;
  storyboardBlocker?: string;
  openingStoryboard: boolean;
  onStoryboard: () => void;
  onRead: () => void;
  onWrite: () => void;
  onPause: () => void;
  pausing: boolean;
  onAdvanced: () => void;
  needsStory: boolean;
  storyReviewed: boolean;
}) {
  const status = scriptStatus(snapshot);
  const canRead = saved && stage === 0;
  const download = saved && stage === 4;
  const produce = saved && stage === 3;
  const processing = active || pending || status.state === "writing";
  const job = snapshot.activeJob;
  const label =
    status.state === "writing"
      ? status.label
      : active
        ? currentAction(active)
        : pending
          ? "正在提交写作任务"
          : status.state === "blocked" && snapshot.error
            ? "写作中断，已保存的内容仍可查看"
            : saved && !status.saved
              ? "已保存旧稿，请在「高级」中核对正文。"
              : snapshot.status === "paused" && !saved
                ? "已暂停，可从上次保存处继续"
                : status.label;
  const reason =
    blocked ?? (produce ? storyboardBlocker : !saved ? taskBlocker : undefined);
  const waiting =
    job?.status === "QUEUED"
      ? "排队中"
      : job?.status === "COMMITTING"
        ? "正在保存"
        : null;
  const downloadUrl =
    writingUrl(snapshot.id) +
    "/export?format=docx&unitKey=" +
    encodeURIComponent(unitKey);
  return (
    <section
      aria-label="写作进度"
      className="border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4"
    >
      <div className="min-w-0 flex-1 basis-56 text-sm">
        <p role="status" className="font-medium">
          {processing
            ? !job && status.state !== "writing"
              ? "正在提交，请稍候。"
              : (saved ? "正文已保存，" : "") +
                (waiting ?? "后台处理中") +
                "，可关闭页面"
            : label}
        </p>
        {!processing && !saved && <WritingStopNotice snapshot={snapshot} />}
        {reason && !processing && (
          <p className="text-muted-foreground mt-1 break-words">{reason}</p>
        )}
        {!saved && !reason && !processing && (
          <p className="text-muted-foreground mt-1 text-xs">
            {needsStory
              ? "先核对当前故事需求，已有稿件会保留。"
              : "按已保存的内容接着写，后台会逐步保存。"}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {processing ? (
          <>
            <button className={WRITING_PRIMARY} aria-busy disabled>
              <Loader2
                aria-hidden
                size={15}
                className="mr-1 inline animate-spin"
              />
              {label}…
            </button>
            {job && (
              <WritingActionButton
                className={WRITING_BUTTON}
                pending={pausing || snapshot.status === "pause_requested"}
                pendingLabel="正在暂停…"
                onClick={onPause}
              >
                暂停后续步骤
              </WritingActionButton>
            )}
          </>
        ) : download && !reason ? (
          <a href={downloadUrl} className={WRITING_PRIMARY}>
            <Download size={15} aria-hidden className="mr-1 inline" />
            下载剧本 DOCX
          </a>
        ) : (
          <WritingActionButton
            className={WRITING_PRIMARY}
            pending={openingStoryboard}
            pendingLabel="正在打开本集分镜…"
            disabled={!!reason}
            onClick={produce ? onStoryboard : canRead ? onRead : onWrite}
          >
            {download
              ? "下载剧本 DOCX"
              : produce
                ? "拆成分镜"
                : canRead
                  ? "看剧本"
                  : needsStory
                    ? storyReviewed
                      ? "确认故事需求"
                      : "审核故事需求"
                    : "继续写"}
          </WritingActionButton>
        )}
        <button
          type="button"
          className={WRITING_BUTTON}
          disabled={openingStoryboard}
          onClick={onAdvanced}
        >
          高级
        </button>
      </div>
    </section>
  );
}
