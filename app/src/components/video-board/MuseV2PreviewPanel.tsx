"use client";

import type { MuseV2CompileResult, MuseV2Task } from "@/lib/muse-v2-compiler";
import type { VideoBoardCard } from "@/lib/video-board";

type MuseV2PreviewPanelProps = {
  result?: MuseV2CompileResult | null;
  card?: VideoBoardCard;
  directorPrompt?: string;
};

function stateSummary(task: MuseV2Task, key: "initialState" | "endingState") {
  const state = task[key].state;
  return JSON.stringify(state, null, 2);
}

function originalShots(card: VideoBoardCard | undefined, shotIds: string[]) {
  if (!card?.direction?.shots.length || !card.shotSources?.length) return "";
  const selected = card.shotSources
    .map((source, index) =>
      shotIds.includes(source.shotId) ? card.direction?.shots[index] : undefined
    )
    .filter(Boolean);
  return JSON.stringify(selected, null, 2);
}

/** 只读的导演稿与 Muse V2 交接预览。这里不提供生成按钮。 */
export function MuseV2PreviewPanel({
  result,
  card,
  directorPrompt = "",
}: MuseV2PreviewPanelProps) {
  if (!result) return null;
  const sourcePrompt = directorPrompt || card?.prompt || "";
  return (
    <section
      aria-label="Muse V2 执行预览"
      data-testid="muse-v2-preview"
      className="border-border bg-muted/20 space-y-4 rounded-lg border p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">Muse V2 执行预览</h3>
          <p className="text-muted-foreground text-sm">
            仅展示编译结果，不会提交真实 Muse 任务
          </p>
        </div>
        <span className="rounded border px-2 py-1 text-xs">
          {result.formalEligible ? "待人工确认" : "存在待补或失败项"}
        </span>
      </header>

      {sourcePrompt && (
        <details open>
          <summary className="cursor-pointer font-medium">
            A 原始导演分镜
          </summary>
          <pre className="bg-background mt-2 max-h-64 overflow-auto rounded p-3 text-xs whitespace-pre-wrap">
            {sourcePrompt}
          </pre>
        </details>
      )}

      {result.tasks.map((task) => (
        <article
          key={task.taskId}
          data-testid={`muse-v2-task-${task.taskId}`}
          className="border-border bg-background space-y-3 rounded-md border p-3"
        >
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <strong>{task.shotIds.join("、")}</strong>
            <span>模式 {task.mode}</span>
            <span>
              导演 {task.directorDuration} ms · Muse {task.generationDuration}{" "}
              ms · 后期 {task.editDuration} ms
            </span>
            <span className="rounded border px-2 py-0.5 text-xs">
              {task.status}
            </span>
          </div>

          {card && (
            <details>
              <summary className="cursor-pointer font-medium">
                A 本任务对应的原始导演镜头
              </summary>
              <pre className="bg-muted/30 mt-2 max-h-64 overflow-auto rounded p-3 text-xs whitespace-pre-wrap">
                {originalShots(card, task.shotIds)}
              </pre>
            </details>
          )}

          <details open>
            <summary className="cursor-pointer font-medium">
              B Muse 最终执行提示词
            </summary>
            <pre className="bg-muted/30 mt-2 rounded p-3 text-xs whitespace-pre-wrap">
              {task.prompt}
            </pre>
          </details>

          <div className="grid gap-3 text-xs md:grid-cols-3">
            <div>
              <h4 className="font-medium">C 人物参考素材</h4>
              <ul className="mt-1 list-disc pl-4">
                {task.references
                  .filter((reference) =>
                    ["identity", "costume"].includes(reference.purpose)
                  )
                  .map((reference) => (
                    <li
                      key={`${task.taskId}-${reference.assetId}-${reference.purpose}-${reference.mediaId}`}
                    >
                      {reference.name} · {reference.purpose} ·{" "}
                      {reference.mediaId}
                    </li>
                  ))}
              </ul>
            </div>
            <div>
              <h4 className="font-medium">D 场景参考素材</h4>
              <ul className="mt-1 list-disc pl-4">
                {task.references
                  .filter((reference) => reference.purpose === "space")
                  .map((reference) => (
                    <li
                      key={`${task.taskId}-${reference.assetId}-${reference.purpose}-${reference.mediaId}`}
                    >
                      {reference.name} · {reference.mediaId}
                    </li>
                  ))}
              </ul>
            </div>
            <div>
              <h4 className="font-medium">E 道具参考素材</h4>
              <ul className="mt-1 list-disc pl-4">
                {task.references
                  .filter((reference) => reference.purpose === "prop")
                  .map((reference) => (
                    <li
                      key={`${task.taskId}-${reference.assetId}-${reference.purpose}-${reference.mediaId}`}
                    >
                      {reference.name} · {reference.mediaId}
                    </li>
                  ))}
              </ul>
            </div>
          </div>

          <details>
            <summary className="cursor-pointer font-medium">
              G 初始状态和结束状态
            </summary>
            <div className="mt-2 grid gap-3 md:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-medium">导演预期初始状态</p>
                <pre className="bg-muted/30 overflow-auto rounded p-2 text-xs">
                  {stateSummary(task, "initialState")}
                </pre>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium">导演预期结束状态</p>
                <pre className="bg-muted/30 overflow-auto rounded p-2 text-xs">
                  {stateSummary(task, "endingState")}
                </pre>
              </div>
              <p className="text-muted-foreground mt-2 text-xs">
                实际生成状态：
                {task.actualState ? "已有独立候选回执" : "尚未生成，保持空值"}
              </p>
            </div>
          </details>

          <div>
            <h4 className="text-sm font-medium">H 质量检查</h4>
            <ul className="mt-1 grid gap-1 text-xs md:grid-cols-2">
              {task.checks.map((check, index) => (
                <li key={`${task.taskId}-check-${index}`}>
                  <strong>{check.status}</strong> {check.field} · {check.reason}
                </li>
              ))}
            </ul>
          </div>
        </article>
      ))}

      <details>
        <summary className="cursor-pointer font-medium">
          F 后续时间轴重算结果
        </summary>
        <ul className="mt-2 grid gap-1 text-xs md:grid-cols-2">
          {result.timeline.map((item) => (
            <li key={item.shotId}>
              {item.shotId} · 导演 {item.directorStartMs}–{item.directorEndMs}ms
              · Muse {item.generationStartMs}–{item.generationEndMs}ms · 后期{" "}
              {item.editStartMs}–{item.editEndMs}ms
            </li>
          ))}
        </ul>
      </details>

      <div>
        <h4 className="text-sm font-medium">I 缺失素材及风险说明</h4>
        {result.missingAssets.length ? (
          <ul className="mt-1 list-disc pl-4 text-xs">
            {result.missingAssets.map((asset) => (
              <li key={`${asset.assetId}-${asset.requirement}`}>
                {asset.severity} · {asset.name} · {asset.reason}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground mt-1 text-xs">没有缺失素材记录</p>
        )}
      </div>
    </section>
  );
}
