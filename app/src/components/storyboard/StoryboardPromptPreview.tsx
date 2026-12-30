"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  formatStoryboardPrompt,
  type StoryboardPromptShot,
} from "@/lib/storyboard-prompt-preview";

export function StoryboardPromptText({
  text,
  label,
}: {
  text: string;
  label: string;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [feedback, setFeedback] = useState("");
  const [copying, setCopying] = useState(false);
  return (
    <div className="min-w-0 space-y-2">
      <textarea
        ref={textarea}
        readOnly
        rows={6}
        aria-label={label}
        className="border-border bg-background w-full rounded-md border p-2 text-xs"
        value={text}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={copying}
        onClick={async () => {
          setCopying(true);
          setFeedback("");
          try {
            await navigator.clipboard.writeText(text);
            setFeedback("已复制");
          } catch {
            textarea.current?.focus();
            textarea.current?.select();
            setFeedback("浏览器无法自动复制，已选中文字，请手动复制。");
          } finally {
            setCopying(false);
          }
        }}
      >
        {copying ? `正在复制${label}…` : `复制${label}`}
      </Button>
      {feedback && (
        <p role="status" className="text-sm">
          {feedback}
        </p>
      )}
    </div>
  );
}

export function TimedSegmentPrompt({
  shots,
  originMs,
  version,
  aspect,
  model,
  modelConfigId,
  blocked,
}: {
  shots: StoryboardPromptShot[];
  originMs: number;
  version: number;
  aspect: string;
  model?: string;
  modelConfigId?: string;
  blocked?: string;
}) {
  const [soundMode, setSoundMode] = useState<"post" | "native">("post");
  return (
    <details className="space-y-2 rounded-md border p-2 text-sm">
      <summary className="min-h-8 cursor-pointer font-medium">
        本段提示词模板
      </summary>
      {blocked ? (
        <p className="text-muted-foreground">{blocked}</p>
      ) : (
        <>
          <p className="text-muted-foreground">
            来源分镜 v{version} · 使用段内时间 ·
            确认外部通道的多镜与画面来源能力后使用。
          </p>
          <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">模型档案</dt>
              <dd>{model || "尚未选择模型"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">模型配置</dt>
              <dd>{modelConfigId || "跟随项目默认配置"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">画幅</dt>
              <dd>{aspect || "沿用分镜设置"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">提示词版本</dt>
              <dd>分镜 v{version} · 段内时间模板</dd>
            </div>
          </dl>
          <label className="flex flex-wrap items-center gap-2">
            声音方案
            <select
              className="border-border bg-background min-h-9 rounded-md border px-2"
              value={soundMode}
              onChange={(event) =>
                setSoundMode(
                  event.target.value === "native" ? "native" : "post"
                )
              }
            >
              <option value="post">后期配音与音效</option>
              <option value="native">通道支持原生声音</option>
            </select>
          </label>
          <StoryboardPromptText
            key={`${version}:${soundMode}`}
            label="本段模板"
            text={formatStoryboardPrompt({
              shots,
              originMs,
              aspect,
              soundMode,
              references: ["请按目标通道绑定素材并填写各自用途。"],
            })}
          />
        </>
      )}
    </details>
  );
}
