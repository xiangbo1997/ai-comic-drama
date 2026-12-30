"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ListChecks, RefreshCw } from "lucide-react";
import {
  treatments,
  imageMethod,
  type EpisodeList,
  type EpisodeItem,
  type Treatment,
} from "@/lib/assets/episode-list";
import { assetRequest, ASSET_INPUT, ASSET_LABEL } from "./asset-api";
import { Button } from "@/components/ui/button";

const endpoint = "/api/assets/episode-list";
type Target = { workspaceId: string; episode: number };
export function ChooseEpisode() {
  const query = useQuery({
    queryKey: ["asset-episodes"],
    queryFn: () => assetRequest<(Target & { title: string })[]>(endpoint),
    retry: false,
  });
  const [index, pick] = useState("");
  const selected = index !== "" ? query.data?.[Number(index)] : undefined;
  if (!query.data?.length) return null;
  return (
    <div className="space-y-3">
      <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
        <ListChecks size={16} />
        分集资产清单
        <select
          className={ASSET_INPUT + " max-w-sm"}
          value={index}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">选择作品和集数</option>
          {query.data.map((t, i) => (
            <option key={t.workspaceId + "-" + t.episode} value={i}>
              {t.title} · 第 {t.episode} 集
            </option>
          ))}
        </select>
      </label>
      {selected && (
        <EpisodeListPanel
          key={index}
          workspaceId={selected.workspaceId}
          episode={selected.episode}
        />
      )}
    </div>
  );
}
export function EpisodeListPanel({
  workspaceId,
  episode,
  version,
  blocked = false,
}: Target & { version?: number; blocked?: boolean }) {
  const client = useQueryClient();
  const key = ["episode-assets", workspaceId, episode, version];
  const query = useQuery({
    queryKey: key,
    queryFn: () =>
      assetRequest<EpisodeList>(
        endpoint +
          "?" +
          new URLSearchParams({ workspaceId, episode: String(episode) })
      ),
    refetchInterval: (q) =>
      q.state.data?.status === "processing" ? 1600 : 12000,
    retry: false,
  });
  const list = query.data;
  const [pending, setPending] = useState("");
  const [message, notify] = useState("");
  const [name, rename] = useState("");
  const [kind, setKind] = useState<EpisodeItem["kind"]>("prop");
  const [failure, fail] = useState("");
  if (query.error || !list)
    return (
      <div role="status" className="py-2 text-sm">
        {query.error?.message ?? "正在核对本集版本…"}
        {query.error && (
          <button
            className="ml-2 underline"
            onClick={() => void query.refetch()}
          >
            重新核对
          </button>
        )}
      </div>
    );
  const { source, items, status } = list;
  const stale =
    blocked || (version !== undefined && version !== source.version);
  const working = status === "processing" || pending === "judge";
  const disabled = stale || working || !!pending;
  const save = async (
    action: "confirm" | "judge" | "edit",
    target: string,
    choice?: { name: string; kind: EpisodeItem["kind"]; method: Treatment }
  ) => {
    if (disabled) return;
    setPending(target);
    fail("");
    notify("");
    try {
      const result = await assetRequest<EpisodeList>(endpoint, {
        action,
        workspaceId,
        episode,
        version: list.version,
        choice,
      });
      client.setQueryData(key, result);
      if (target === "add") rename("");
      notify(
        action === "confirm"
          ? "本版清单已确认，未提交出图。"
          : action === "edit"
            ? "作者选择已保存，后续判断将保留。"
            : result.status === "ready"
              ? "本集清单已更新。"
              : ""
      );
    } catch (e) {
      fail(e instanceof Error ? e.message : "请刷新重试。");
      void query.refetch();
    } finally {
      setPending("");
    }
  };
  const heading = "第 " + episode + " 集 · 资产清单";
  return (
    <section
      aria-label={heading}
      className="bg-card text-card-foreground space-y-4 rounded-xl border p-4 text-sm shadow-sm sm:p-5"
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{heading}</h2>
          <p className="text-muted-foreground mt-1">
            正文 v{source.revisionNumber} ·{" "}
            {source.version ? "分镜 v" + source.version : "仅正文"} ·{" "}
            {list.confirmed
              ? "已确认"
              : status === "ready"
                ? "待确认"
                : working
                  ? "判断中"
                  : "清单待更新"}
          </p>
        </div>
        {status === "ready" ? (
          <Button
            disabled={disabled || list.confirmed}
            onClick={() => void save("confirm", "confirm")}
          >
            {pending === "confirm"
              ? "正在确认…"
              : list.confirmed
                ? "清单已确认"
                : "确认本集清单"}
          </Button>
        ) : (
          <Button
            disabled={disabled}
            onClick={() => void save("judge", "judge")}
          >
            <RefreshCw className={working ? "animate-spin" : ""} size={16} />
            {working
              ? "正在核对逐镜证据…"
              : status === "failed"
                ? "重新判断本集"
                : "更新本集清单"}
          </Button>
        )}
      </header>
      <p className="text-muted-foreground text-xs">
        判断使用文字模型。确认只保存清单，出图另行核价。
      </p>
      {stale && <p role="alert">请先保存分镜并刷新当前版本。</p>}
      {(failure || list.error) && (
        <p role="alert" className="text-destructive">
          {failure || list.error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {!!list.rejected && (
        <p>已去掉 {list.rejected} 项无法核对的引文或判断。</p>
      )}
      {!!list.changes.length && (
        <details>
          <summary className="cursor-pointer text-xs">
            本次变化 · {list.changes.length} 项
          </summary>
          {list.changes.map((s) => (
            <p key={s}>{s}</p>
          ))}
        </details>
      )}
      <div className="divide-y">
        {items.map((i) => (
          <article key={i.id} className="space-y-2 py-3 first:pt-0">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-base">{i.name}</strong>
              <span className="text-muted-foreground text-xs">
                {ASSET_LABEL[i.kind]}
              </span>
              <span className="bg-primary/10 text-primary rounded-md px-2 py-1 text-xs">
                {i.manual
                  ? "作者指定"
                  : i.selected
                    ? "建议保留"
                    : i.method === "check"
                      ? "待核对"
                      : "无需建档"}
              </span>
              {i.assetId && <span>已建档</span>}
              {imageMethod(i.method) && !i.mediaId && (
                <span className="text-amber-700 dark:text-amber-300">缺图</span>
              )}
              {i.approved && <span>已审核</span>}
              {!!i.referenced?.length && (
                <span
                  title={i.referenced.map((k) => list.labels?.[k]).join("、")}
                >
                  本镜已引用
                </span>
              )}
              <select
                className={ASSET_INPUT + " ml-auto w-auto max-w-full"}
                aria-label={i.name + "的处理方式"}
                value={i.method}
                disabled={disabled}
                onChange={(e) =>
                  void save("edit", i.id, {
                    name: i.name,
                    kind: i.kind,
                    method: e.target.value as Treatment,
                  })
                }
              >
                {Object.entries(treatments).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <p>{pending === i.id ? "正在保存选择…" : i.reason}</p>
            <div className="space-y-1 border-l-2 pl-3 text-xs leading-5 break-words">
              {i.appearances.slice(0, 2).map((a) => (
                <p key={a.shot + a.quote}>
                  <span className="text-muted-foreground">
                    {list.labels?.[a.shot] ?? "原文"}
                  </span>
                  　「
                  {a.quote}」
                </p>
              ))}
            </div>
            {i.appearances.length > 2 && (
              <details>
                <summary className="cursor-pointer text-xs">
                  其余 {i.appearances.length - 2} 处原句
                </summary>
                {i.appearances.slice(2).map((a) => (
                  <p key={a.shot + a.quote}>
                    {list.labels?.[a.shot] ?? "原文"}「{a.quote}」
                  </p>
                ))}
              </details>
            )}
          </article>
        ))}
      </div>
      <form
        className="flex flex-wrap items-center gap-2 border-t pt-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim())
            void save("edit", "add", {
              kind,
              name: name.trim(),
              method: "image",
            });
        }}
      >
        <select
          aria-label="补充类型"
          className={ASSET_INPUT + " w-auto"}
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          {Object.entries(ASSET_LABEL).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
            </option>
          ))}
        </select>
        <input
          className={ASSET_INPUT + " min-w-28 flex-1"}
          value={name}
          onChange={(e) => rename(e.target.value)}
          maxLength={120}
          placeholder="手动补充名称"
          aria-label="补充名称"
        />
        <Button
          variant="outline"
          disabled={disabled || !name.trim()}
          type="submit"
        >
          {pending === "add" ? "正在加入…" : "加入清单"}
        </Button>
      </form>
    </section>
  );
}
