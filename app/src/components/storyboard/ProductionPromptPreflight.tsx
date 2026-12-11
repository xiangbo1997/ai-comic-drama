"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  formatStoryboardPrompt,
  type ProductionPromptPreview,
} from "@/lib/storyboard-prompt-preview";
import { storyboardTime } from "@/lib/timed-storyboard";
import { StoryboardPromptText } from "./StoryboardPromptPreview";

const inputLabels: Record<string, string> = {
  "image-to-video": "本镜首帧图",
  "previous-tail": "上一镜尾帧",
  "asset-references": "资产参考图直出",
};

export function ProductionPromptPreflight({
  projectId,
  sceneId,
  configId,
  revision,
  busy,
  onChoose,
}: {
  projectId: string;
  sceneId: string;
  configId?: string;
  revision: string;
  busy: boolean;
  onChoose: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["production-prompt", projectId, sceneId, configId, revision],
    enabled: open && !busy,
    retry: false,
    queryFn: async () => {
      const search = new URLSearchParams({ promptPreview: "1", sceneId });
      if (configId) search.set("videoConfigId", configId);
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/storyboard-import?${search}`,
        {
          cache: "no-store",
        }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok || !result)
        throw new Error(result?.error || "制作预检读取失败");
      return result as ProductionPromptPreview;
    },
  });
  const loading = open && (busy || query.isFetching || query.isPending);
  const data = open && !loading && !query.isError ? query.data : undefined;
  return (
    <section
      aria-label="本段制作预检"
      className="min-w-0 space-y-2 rounded-md border p-3"
    >
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "收起本段制作预检" : "核对本段制作输入"}
        </Button>
        {open && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void query.refetch()}
          >
            {loading ? "正在核对制作输入…" : "重新核对制作输入"}
          </Button>
        )}
      </div>
      {loading && (
        <p role="status" className="text-sm">
          正在读取逐镜参考与生成条件…
        </p>
      )}
      {open && !loading && query.isError && (
        <p role="alert" className="text-destructive text-sm">
          {query.error.message}。请重新核对。
        </p>
      )}
      {data && (
        <div className="space-y-3">
          <p className="text-muted-foreground text-xs break-words">
            {data.segmentId ?? "本镜"} ·{" "}
            {data.sourceVersion
              ? `来源分镜 v${data.sourceVersion}`
              : "项目内分镜"}{" "}
            · {data.aspect} · 输入校验码 {data.sourceFingerprint.slice(0, 12)}
          </p>
          <p className="text-muted-foreground text-xs">
            预检依据当前保存的素材绑定。模板供整理画面，当前制作默认在后期加入可听对白。
          </p>
          {data.shots.map(
            ({
              shot,
              sceneId: id,
              duration,
              mode,
              issue,
              slots,
              model,
              warnings,
              state,
            }) => (
              <article
                key={id}
                className="space-y-2 rounded-md border p-2 text-sm"
              >
                <h4 className="font-medium break-words">
                  {shot.id} · {inputLabels[mode]}
                </h4>
                <p className="text-muted-foreground text-xs">
                  集内 {storyboardTime(shot.startMs)}–
                  {storyboardTime(shot.endMs)} · 段内{" "}
                  {storyboardTime(shot.startMs - data.originMs)}–
                  {storyboardTime(shot.endMs - data.originMs)}
                  {" · "}制作目标 {duration} 秒
                  {shot.sourceLine && ` · 原文第 ${shot.sourceLine} 行`}
                  {model && ` · ${model}`}
                </p>
                {issue && (
                  <p className="text-destructive break-words">{issue}</p>
                )}
                {warnings?.map((warning, index) => (
                  <p key={index} className="text-muted-foreground break-words">
                    {warning}
                  </p>
                ))}
                {!!slots.length && (
                  <ul className="space-y-1 text-xs">
                    {slots.map(({ slot, purpose, name, version }) => (
                      <li key={slot} className="break-words">
                        {slot} · {purpose} · {name} · 素材版本{" "}
                        {version.slice(0, 12)}
                      </li>
                    ))}
                  </ul>
                )}
                {(shot.dialogue || shot.sound) && (
                  <p className="break-words">
                    声音交接 ·{" "}
                    {[
                      shot.dialogue &&
                        `${shot.speaker || "说话人待核对"}「${shot.dialogue}」`,
                      shot.sound,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
                {shot.continuity && (
                  <p className="text-muted-foreground break-words">
                    连戏 · {shot.continuity}
                  </p>
                )}
                {state && (
                  <p className="text-muted-foreground break-words whitespace-pre-line">
                    {state}
                  </p>
                )}
                {id !== sceneId && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onChoose(id)}
                  >
                    打开{shot.id}
                  </Button>
                )}
                {id === sceneId && !issue && (
                  <details className="space-y-2">
                    <summary className="min-h-8 cursor-pointer font-medium">
                      本镜提示词模板
                    </summary>
                    <StoryboardPromptText
                      key={data.sourceFingerprint}
                      label="本镜模板"
                      text={formatStoryboardPrompt({
                        shots: [
                          { ...shot, endMs: shot.startMs + duration * 1000 },
                        ],
                        originMs: shot.startMs,
                        aspect: data.aspect,
                        references: slots.map(
                          ({ slot, purpose, name }) =>
                            `${slot} · ${purpose} · ${name}`
                        ),
                      })}
                    />
                  </details>
                )}
              </article>
            )
          )}
        </div>
      )}
    </section>
  );
}
