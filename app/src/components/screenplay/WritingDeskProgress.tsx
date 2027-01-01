import { Loader2 } from "lucide-react";
import { scriptStatus } from "@/lib/screenplay/contracts";
import type { questionForAuthor } from "@/lib/screenplay/desk";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import { WritingActionButton } from "./WritingActionButton";
import {
  currentWritingStop,
  WRITING_STOP_NEXT,
  WRITING_STOP_REASONS,
  type WritingStopCode,
} from "@/lib/screenplay/stop-reason";
import {
  unitLabel,
  WRITING_BUTTON,
  WRITING_PRIMARY,
  type WritingJobTarget,
} from "./writing-api";

/** 这几种停下，光点“继续写”不够，要告诉作者先做什么。其余的继续写会自动处理。 */
const ACT_ON: WritingStopCode[] = [
  "config",
  "output_truncated",
  "invalid_output",
  "outcome_unknown",
  "locked",
];
const NAMES = {
  idea: "故事",
  skeleton: "故事结构",
  plan: "分集安排",
  outline: "大纲",
  beats: "场面",
  script: "正文",
};

const draftName = (
  { kind, unitKey }: Pick<WritingArtifactSnapshot, "kind" | "unitKey">,
  snapshot: WritingSnapshot
) => {
  const order = snapshot.units.find(({ key }) => key === unitKey)?.order;
  return (
    (order && snapshot.units.length > 1
      ? `第 ${order} ${unitLabel(snapshot.settings)}`
      : "") + NAMES[kind]
  );
};

function doing(job: WritingJobTarget, snapshot: WritingSnapshot) {
  const target = draftName({ ...job, kind: job.artifactKind }, snapshot);
  switch (job.action) {
    case "final_review":
      return "正在通读整部剧本";
    case "review":
      return "正在检查" + target;
    case "revise":
      return "正在修改" + target;
    case "parse":
      return "正在读你改过的" + target;
    case "polish":
      return "正在润色台词";
    case "analyze_requirements":
    case "inspect_requirements":
      return "正在分析故事";
    default:
      return "正在写" + target;
  }
}

/** 整页唯一的进度。写作中只有一个“暂停”。 */
export function WritingDeskProgress({
  snapshot,
  active,
  pending,
  pausing,
  blocker,
  action,
  question,
  onAccept,
  onPause,
}: {
  snapshot: WritingSnapshot;
  active: WritingJobTarget | null;
  pending: boolean;
  pausing: boolean;
  blocker?: string;
  action?: { label: string; onClick: () => void };
  /** 导演拿不准、要作者点头的那一个问题。 */
  question?: ReturnType<typeof questionForAuthor>;
  onAccept: () => void;
  onPause: () => void;
}) {
  const status = scriptStatus(snapshot);
  const unit = unitLabel(snapshot.settings);
  const stopping = pausing || snapshot.status === "pause_requested";
  const stop = currentWritingStop(snapshot);
  const written = new Set(
    snapshot.artifacts
      .filter((a) => a.kind === "script" && a.text.trim())
      .map((a) => a.unitKey)
  );
  const savedCount = Math.max(status.saved, written.size);
  const left = snapshot.units.filter(({ key }) => !written.has(key));
  const missing =
    left.length && left.length <= 5
      ? `第 ${left.map(({ order }) => order).join("、")} ${unit}`
      : ` ${status.total - savedCount} ${unit}`;
  const working = !!active || pending;
  const has = (kind: "skeleton" | "plan") =>
    snapshot.artifacts.some((a) => a.kind === kind && !!a.revisionId);
  const label = stopping
    ? "写完当前这一步就停"
    : active
      ? doing(active, snapshot)
      : pending
        ? "正在开始"
        : status.total > 0 && savedCount >= status.total
          ? "剧本写好了"
          : savedCount
            ? `还差${missing}`
            : has("plan")
              ? "停在写正文之前，故事和分集安排都写好了"
              : has("skeleton")
                ? "停在故事结构之后，分集安排和正文还没写"
                : snapshot.status === "paused"
                  ? "已暂停，正文还没写"
                  : ["failed", "needs_review", "unknown"].includes(
                        snapshot.status
                      )
                    ? "写作停下了"
                    : "还没开始写";
  return (
    <section
      aria-label="写作进度"
      className={`border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${question ? "" : "lg:sticky lg:top-2 lg:z-20"}`}
    >
      <div className="min-w-0 flex-1 basis-56 space-y-1 text-sm">
        <p role="status" className="flex items-center gap-2 font-medium">
          {working && (
            <Loader2
              size={16}
              aria-hidden
              className="text-primary shrink-0 motion-safe:animate-spin"
            />
          )}
          {label}
        </p>
        {working ? (
          <p className="text-muted-foreground">
            {status.total > 1 &&
              `已写好 ${savedCount}/${status.total} ${unit}，`}
            可以关掉页面，写好会自动保存。
          </p>
        ) : question ? (
          <div className="space-y-1 leading-6">
            <p>
              {draftName(question.artifact, snapshot)}有一处要你决定：
              {question.issue.message}
            </p>
            {question.issue.proposedChange && (
              <p className="text-muted-foreground">
                导演建议：{question.issue.proposedChange}
              </p>
            )}
            <p className="text-muted-foreground">
              不想这样改，就直接告诉导演你的想法。
            </p>
          </div>
        ) : blocker ? (
          <p className="text-muted-foreground break-words">{blocker}</p>
        ) : (
          <p className="text-muted-foreground">
            {stop && ACT_ON.includes(stop.code)
              ? `${WRITING_STOP_REASONS[stop.code]}。${WRITING_STOP_NEXT[stop.code]}`
              : action?.label.startsWith("继续") &&
                `点“${action.label}”，导演会从这里接着写。`}
          </p>
        )}
      </div>
      {(active || (!pending && (question || action))) && (
        // 手机上固定在底部，右边留给导演按钮。
        <div className="max-lg:bg-background/95 max-lg:border-border max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-20 max-lg:flex max-lg:border-t max-lg:py-5 max-lg:pr-36 max-lg:pl-4">
          {active ? (
            <WritingActionButton
              className={`${WRITING_BUTTON} min-h-11 max-lg:flex-1`}
              pending={stopping}
              pendingLabel="正在暂停…"
              onClick={onPause}
            >
              暂停
            </WritingActionButton>
          ) : question && !pending ? (
            <button
              type="button"
              className={`${WRITING_PRIMARY} min-h-11 max-lg:flex-1`}
              onClick={onAccept}
            >
              按建议改，接着写
            </button>
          ) : (
            action &&
            !pending && (
              <button
                type="button"
                className={`${WRITING_PRIMARY} min-h-11 max-lg:flex-1`}
                onClick={action.onClick}
              >
                {action.label}
              </button>
            )
          )}
        </div>
      )}
    </section>
  );
}
