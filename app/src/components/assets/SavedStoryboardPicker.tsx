"use client";
import { useEffect, useRef } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { TimedDocument } from "@/lib/timed-storyboard";
import { savedStoryboardQuery } from "@/lib/assets/saved-storyboard";
import { assetRequest, ASSET_INPUT } from "./asset-api";

const endpoint = "/api/timed-storyboard";
type Saved = { href: string; title: string; version: number };

/** 直接读取网站里已保存的分镜，读到的内容和上传分镜 JSON 走同一条识别流程。 */
export function SavedStoryboardPicker({
  initial,
  disabled,
  onFile,
}: {
  /** 从分镜或画板进入时带来的工作区参数 */
  initial?: string;
  disabled: boolean;
  onFile: (file: File) => void;
}) {
  const list = useQuery({
    queryKey: ["saved-storyboards"],
    queryFn: () => assetRequest<{ items: Saved[] }>(endpoint + "?list=1"),
    retry: false,
  });
  const read = useMutation({
    mutationFn: async (query: string) => {
      const { title, document } = await assetRequest<{
        title: string;
        document: TimedDocument;
      }>(`${endpoint}?${query}`);
      if (!document.boards.length)
        throw new Error("这份分镜还没有生成镜头，请先回到时间分镜生成。");
      // 绑定剧本的字段只在站内有效，识别只需要分镜内容。
      const { screenplay: _, ...contents } = document;
      return new File(
        [JSON.stringify(contents)],
        `${title.replace(/\.[a-z0-9]+$/iu, "")}.json`,
        { type: "application/json" }
      );
    },
    onSuccess: onFile,
  });
  const requested = useRef(false);
  const { mutate } = read;
  useEffect(() => {
    const query = initial && savedStoryboardQuery(initial);
    if (!query || disabled || requested.current) return;
    const task = window.setTimeout(() => {
      requested.current = true;
      mutate(query);
    }, 0);
    return () => window.clearTimeout(task);
  }, [initial, disabled, mutate]);
  const items = list.data?.items ?? [];
  if (list.isSuccess && !items.length) return null;
  return (
    <div className="space-y-1 text-sm">
      <label className="block space-y-1">
        <span>选择已保存的分镜</span>
        <select
          className={ASSET_INPUT}
          value={read.variables ?? ""}
          disabled={disabled || list.isPending || read.isPending}
          onChange={(event) =>
            event.target.value && read.mutate(event.target.value)
          }
        >
          <option value="">
            {list.isPending ? "正在读取已保存的分镜…" : "请选择"}
          </option>
          {items.map(({ href, title, version }) => {
            const query = savedStoryboardQuery(href);
            return (
              query && (
                <option key={href} value={query}>
                  {title} · 版本 {version}
                </option>
              )
            );
          })}
        </select>
      </label>
      {read.isPending && (
        <p role="status" className="flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" />
          正在读取分镜…
        </p>
      )}
      {read.isSuccess && !disabled && (
        <p role="status">
          已读取“{read.data.name}”，请选择下方一种方式识别素材。
        </p>
      )}
      {list.error && (
        <p role="alert" className="text-destructive">
          {list.error.message}
          <button
            type="button"
            className="ml-2 underline"
            onClick={() => void list.refetch()}
          >
            重新读取
          </button>
        </p>
      )}
      {read.error && (
        <p role="alert" className="text-destructive">
          {read.error.message}
          {read.variables && (
            <button
              type="button"
              className="ml-2 underline"
              disabled={disabled}
              onClick={() => read.mutate(read.variables)}
            >
              重新读取
            </button>
          )}
        </p>
      )}
    </div>
  );
}
