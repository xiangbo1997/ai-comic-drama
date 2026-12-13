"use client";

import { useState } from "react";
import { StoryboardPromptText } from "@/components/storyboard/StoryboardPromptPreview";
import { buildJimengAssetPrompts } from "@/lib/assets/jimeng-prompts";
import { ASSET_INPUT } from "./asset-api";

export function JimengAssetPrompts({
  assets,
}: {
  assets: Parameters<typeof buildJimengAssetPrompts>[0];
}) {
  const [selection, setSelection] = useState("all");
  const prompts = buildJimengAssetPrompts(assets);
  if (!prompts.length) return null;

  const prompt = selection === "all" ? undefined : prompts[Number(selection)];
  return (
    <details className="border-border min-w-0 space-y-2 rounded-lg border p-3">
      <summary className="cursor-pointer text-sm font-medium break-words">
        即梦资产提示词 · {prompts.length} 条
      </summary>
      <label className="block min-w-0 space-y-1 text-sm">
        <span>要复制的提示词</span>
        <select
          className={`${ASSET_INPUT} max-w-full`}
          value={prompt ? selection : "all"}
          onChange={(event) => setSelection(event.target.value)}
        >
          <option value="all">全部即梦资产提示词</option>
          {prompts.map(({ title }, index) => (
            <option key={`${index}:${title}`} value={index}>
              {title}
            </option>
          ))}
        </select>
      </label>
      <StoryboardPromptText
        key={`${prompt ? selection : "all"}:${prompt?.title ?? ""}`}
        label={prompt ? "即梦提示词" : "全部即梦资产提示词"}
        text={
          prompt?.text ??
          prompts.map(({ title, text }) => `${title}\n${text}`).join("\n\n")
        }
      />
    </details>
  );
}
