"use client";

import { useEffect, useMemo, useState } from "react";
import { Bot, Check, Loader2, Play, Send, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModelSelector } from "@/components/ai-models/model-selector";
import type {
  CreationBrief,
  CreationMessage,
  CreationRun,
} from "@/lib/creation-agent";
import { CreationMedia } from "./CreationMedia";

const draftKey = (accountId: string) => "creation-agent:" + accountId;
const activeStatuses = new Set(["queued", "writing", "saving"]);
const statusLabel: Record<string, string> = {
  queued: "已排队",
  writing: "正在生成剧本、分镜和资产计划",
  saving: "正在保存制作结果",
  ready: "制作完成",
  failed: "制作失败",
  unknown: "结果待核对",
  stopped: "已停止",
};
const initialBrief: CreationBrief = {
  title: "",
  requirements: "",
  audience: "女频 / 大众现实向",
  style: "现实向都市短剧",
  aspectRatio: "9:16",
  episodeCount: 10,
  seconds: 60,
};

function readCreationDraft(accountId: string) {
  if (typeof window === "undefined") return null;
  try {
    return JSON.parse(localStorage.getItem(draftKey(accountId)) ?? "null") as {
      brief?: Partial<CreationBrief>;
      messages?: CreationMessage[];
      configId?: string;
      modelId?: string;
    } | null;
  } catch {
    return null;
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof body.error === "string" ? body.error : "请求未完成，请重试"
    );
  return body as T;
}

export function CreationAgentWorkspace({ accountId }: { accountId: string }) {
  const [restored] = useState(() => readCreationDraft(accountId));
  const [brief, setBrief] = useState<CreationBrief>({
    ...initialBrief,
    ...(restored?.brief ?? {}),
  });
  const [messages, setMessages] = useState<CreationMessage[]>(
    restored?.messages ?? []
  );
  const [message, setMessage] = useState("");
  const [run, setRun] = useState<CreationRun | null>(null);
  const [configId, setConfigId] = useState(restored?.configId ?? "");
  const [modelId, setModelId] = useState(restored?.modelId ?? "");
  const [sending, setSending] = useState(false);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    localStorage.setItem(
      draftKey(accountId),
      JSON.stringify({ brief, messages, configId, modelId })
    );
  }, [accountId, brief, messages, configId, modelId]);

  useEffect(() => {
    let active = true;
    void fetch("/api/creation-agent", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok || !active) return;
        const data = await response.json();
        if (active) {
          setRun(data.run ?? null);
          if (data.run?.brief) setBrief(data.run.brief);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!run || !activeStatuses.has(run.status)) return;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(
          "/api/creation-agent?id=" + encodeURIComponent(run.id),
          { cache: "no-store" }
        );
        if (response.ok) setRun((await response.json()).run ?? null);
      } catch {
        // 单次轮询失败保留当前状态，避免覆盖用户输入。
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [run]);

  const canStart = useMemo(
    () =>
      !starting &&
      !stopping &&
      !retrying &&
      brief.requirements.trim().length > 0 &&
      brief.episodeCount >= 1 &&
      brief.episodeCount <= 10 &&
      brief.seconds >= 30 &&
      brief.seconds <= 120 &&
      !!configId &&
      !!modelId &&
      (!run || ["ready", "failed", "stopped", "unknown"].includes(run.status)),
    [brief, configId, modelId, run, starting, stopping, retrying]
  );

  function patchBrief(patch: Partial<CreationBrief>) {
    setBrief((current) => ({ ...current, ...patch }));
  }

  async function chat() {
    const content = message.trim();
    if (!content || sending) return;
    const nextMessages = [...messages, { role: "user" as const, content }];
    setMessages(nextMessages);
    setMessage("");
    setSending(true);
    setError("");
    try {
      const response = await fetch("/api/creation-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "chat",
          messages: nextMessages,
          brief,
          configId,
          modelId,
        }),
      });
      const data = await readJson<{ reply: string; brief: CreationBrief }>(
        response
      );
      setMessages((current) => [
        ...current,
        { role: "assistant", content: data.reply },
      ]);
      setBrief({ ...initialBrief, ...data.brief });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "对话未完成");
      setMessage(content);
    } finally {
      setSending(false);
    }
  }

  async function start() {
    if (!canStart || starting) return;
    setStarting(true);
    setError("");
    try {
      const response = await fetch("/api/creation-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          brief,
          configId,
          modelId,
          operationId: crypto.randomUUID(),
        }),
      });
      setRun((await readJson<{ run: CreationRun }>(response)).run);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "自动制作未启动");
    } finally {
      setStarting(false);
    }
  }

  async function stop() {
    if (!run || stopping) return;
    setStopping(true);
    setError("");
    try {
      const response = await fetch("/api/creation-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop", id: run.id }),
      });
      setRun((await readJson<{ run: CreationRun }>(response)).run);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "停止失败，请重试");
    } finally {
      setStopping(false);
    }
  }

  async function retry() {
    if (!run?.retry || retrying) return;
    setRetrying(true);
    setError("");
    try {
      const response = await fetch("/api/creation-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "retry",
          id: run.id,
          token: run.retry.token,
        }),
      });
      setRun((await readJson<{ run: CreationRun }>(response)).run);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "重试未完成，请核对原任务"
      );
    } finally {
      setRetrying(false);
    }
  }

  return (
    <main className="bg-background text-foreground min-h-[calc(100dvh-9rem)]">
      <div className="mx-auto grid max-w-7xl gap-4 p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(22rem,30rem)]">
        <section className="border-border bg-card flex min-h-[70dvh] min-w-0 flex-col rounded-2xl border">
          <header className="border-border flex items-center gap-3 border-b p-4">
            <div className="bg-primary/10 text-primary rounded-xl p-2">
              <Bot size={20} />
            </div>
            <div>
              <h1 className="text-lg font-semibold">Agent 创作</h1>
              <p className="text-muted-foreground text-xs">
                告诉我故事，我会把它整理成可执行的剧本、分镜和制作计划。
              </p>
            </div>
          </header>
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {messages.length === 0 && (
              <div className="bg-muted/40 rounded-xl p-4 text-sm">
                <p className="font-medium">可以这样开始</p>
                <p className="text-muted-foreground mt-2">
                  “写一个银发母亲维权反击的 10 集都市现实短剧，每集 60
                  秒，结尾保留边界重建。”
                </p>
              </div>
            )}
            {messages.map((item, index) => (
              <article
                key={item.role + "-" + index}
                className={
                  item.role === "user"
                    ? "bg-primary/10 ml-8 rounded-xl p-3 text-sm"
                    : "bg-muted/50 mr-8 rounded-xl p-3 text-sm"
                }
              >
                <p className="text-muted-foreground mb-1 text-xs">
                  {item.role === "user" ? "你" : "Agent"}
                </p>
                <p className="break-words whitespace-pre-wrap">
                  {item.content}
                </p>
              </article>
            ))}
            {sending && (
              <p
                role="status"
                className="text-muted-foreground flex items-center gap-2 text-sm"
              >
                <Loader2 size={15} className="animate-spin" />
                正在理解并填写故事需求…
              </p>
            )}
          </div>
          <form
            className="border-border space-y-3 border-t p-4"
            onSubmit={(event) => {
              event.preventDefault();
              void chat();
            }}
          >
            <textarea
              aria-label="与 Agent 对话"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="描述题材、人物、冲突或你想修改的字段…"
              className="border-border bg-background min-h-24 w-full resize-y rounded-lg border p-3 text-sm"
            />
            <div className="flex items-center justify-between gap-3">
              <ModelSelector
                category="LLM"
                value={configId}
                onChange={(id, model) => {
                  setConfigId(id);
                  setModelId(model);
                }}
                placeholder="选择对话模型"
              />
              <Button
                type="submit"
                disabled={sending || !message.trim()}
                aria-busy={sending || undefined}
              >
                <Send size={15} />
                发送
              </Button>
            </div>
          </form>
        </section>

        <aside className="border-border bg-card flex min-w-0 flex-col gap-4 rounded-2xl border p-4">
          <div>
            <h2 className="font-semibold">故事需求</h2>
            <p className="text-muted-foreground mt-1 text-xs">
              Agent 会直接填写这些字段，你可以继续手动修改。
            </p>
          </div>
          <label className="text-sm">
            作品名称
            <input
              aria-label="作品名称"
              value={brief.title}
              onChange={(event) => patchBrief({ title: event.target.value })}
              className="border-border bg-background mt-1 min-h-10 w-full rounded-lg border p-2"
            />
          </label>
          <label className="text-sm">
            故事需求
            <textarea
              aria-label="故事需求"
              value={brief.requirements}
              onChange={(event) =>
                patchBrief({ requirements: event.target.value })
              }
              className="border-border bg-background mt-1 min-h-36 w-full rounded-lg border p-2"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              目标受众
              <input
                aria-label="目标受众"
                value={brief.audience}
                onChange={(event) =>
                  patchBrief({ audience: event.target.value })
                }
                className="border-border bg-background mt-1 min-h-10 w-full rounded-lg border p-2"
              />
            </label>
            <label className="text-sm">
              风格
              <input
                aria-label="故事风格"
                value={brief.style}
                onChange={(event) => patchBrief({ style: event.target.value })}
                className="border-border bg-background mt-1 min-h-10 w-full rounded-lg border p-2"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              集数
              <input
                aria-label="集数"
                type="number"
                min={1}
                max={10}
                value={brief.episodeCount}
                onChange={(event) =>
                  patchBrief({ episodeCount: Number(event.target.value) })
                }
                className="border-border bg-background mt-1 min-h-10 w-full rounded-lg border p-2"
              />
            </label>
            <label className="text-sm">
              单集秒数
              <input
                aria-label="单集秒数"
                type="number"
                min={30}
                max={120}
                value={brief.seconds}
                onChange={(event) =>
                  patchBrief({ seconds: Number(event.target.value) })
                }
                className="border-border bg-background mt-1 min-h-10 w-full rounded-lg border p-2"
              />
            </label>
          </div>
          <ModelSelector
            category="LLM"
            value={configId}
            onChange={(id, model) => {
              setConfigId(id);
              setModelId(model);
            }}
            placeholder="选择制作模型"
          />
          <div className="border-border rounded-xl border p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">自动制作</h3>
              {run && (
                <span role="status" className="text-muted-foreground text-xs">
                  {statusLabel[run.status] ?? run.status}
                </span>
              )}
            </div>
            {run && activeStatuses.has(run.status) && (
              <p role="status" className="text-muted-foreground mt-2 text-xs">
                后台正在处理。关闭页面不会清除任务，重新打开可继续查看。
              </p>
            )}
            {run?.error && (
              <p role="alert" className="text-destructive mt-2 text-xs">
                {run.error}
              </p>
            )}
            {run?.completedEpisodes !== undefined && run.status !== "ready" && (
              <p className="text-muted-foreground mt-2 text-xs">
                已保留 {run.completedEpisodes}/{run.brief.episodeCount}{" "}
                集的制作结果
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                disabled={!canStart || starting}
                onClick={() => void start()}
                aria-busy={starting || undefined}
              >
                {starting ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Play size={15} />
                )}
                开始自动制作
              </Button>
              {run?.status === "failed" && run.retry && (
                <Button
                  variant="outline"
                  disabled={retrying}
                  onClick={() => void retry()}
                >
                  {retrying
                    ? "正在提交阶段重试…"
                    : run.retry.phase === "saving"
                      ? "重试保存制作结果"
                      : `重试生成第${(run.completedEpisodes ?? 0) + 1}集`}
                </Button>
              )}
              {run && activeStatuses.has(run.status) && (
                <Button
                  variant="outline"
                  disabled={stopping}
                  onClick={() => void stop()}
                >
                  {stopping ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <Square size={15} />
                  )}
                  停止后续步骤
                </Button>
              )}
            </div>
          </div>
          {run?.status === "ready" && run.result && (
            <CreationMedia
              episodes={run.result.episodes}
              llmConfigId={run.configId}
              screenplayId={run.result.screenplayId}
              storyboardId={run.result.storyboardId}
            />
          )}
          {run?.status === "ready" && (
            <p className="flex items-center gap-2 text-xs text-green-600">
              <Check size={15} />
              剧本、分镜和资产结果已保存
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
        </aside>
      </div>
    </main>
  );
}
