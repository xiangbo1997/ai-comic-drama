"use client";

import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSelectedModel } from "./model-selector";

/** 在用到的地方直接换出图或视频模型。换的是默认模型，别的页面也跟着变。 */
export function DefaultModel({
  category,
  disabled,
  onChanged,
}: {
  category: "IMAGE" | "VIDEO";
  disabled?: boolean;
  onChanged?: () => void;
}) {
  const client = useQueryClient();
  const { configs, defaultConfig, isPending } = useSelectedModel(category);
  const change = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(
        `/api/ai-models/configs/${encodeURIComponent(id)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isDefault: true }),
        }
      );
      if (!response.ok) throw new Error("没换成，请再选一次。");
      await client.invalidateQueries({ queryKey: ["ai-configs"] });
    },
    onSuccess: onChanged,
  });
  const label = category === "IMAGE" ? "出图模型" : "视频模型";
  if (isPending) return null;
  if (!configs.length)
    return (
      <Link
        className="inline-flex min-h-9 items-center underline underline-offset-4"
        href={`/settings/ai-models#${category.toLowerCase()}`}
      >
        还没有能用的{label}，去配置
      </Link>
    );
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-2">
      <label className="inline-flex max-w-full items-center gap-2">
        <span className="shrink-0">{label}</span>
        <select
          className="border-border bg-background text-foreground min-h-9 max-w-52 min-w-0 rounded-lg border px-2"
          disabled={disabled || change.isPending}
          value={
            change.isPending ? change.variables : (defaultConfig?.id ?? "")
          }
          onChange={(event) => change.mutate(event.target.value)}
        >
          {configs.map(({ id, provider, selectedModel }) => (
            <option key={id} value={id}>
              {provider.models.find((model) => model.id === selectedModel)
                ?.name ??
                selectedModel ??
                provider.name}
              ，{provider.name}
            </option>
          ))}
        </select>
      </label>
      {change.error && (
        <span role="alert" className="text-destructive">
          {change.error.message}
        </span>
      )}
    </span>
  );
}
