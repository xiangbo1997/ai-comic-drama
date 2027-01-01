"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import type {
  JimengAuth,
  JimengCanvasCheck,
  JimengImportProgress,
  JimengVideoState,
} from "@/lib/jimeng-canvas-plan";

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...(body !== undefined && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "请求失败，请重试。");
  return data;
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "请求失败，请重试。";

const headline: Record<JimengImportProgress["status"], string> = {
  running: "正在导入",
  needs_login: "等待即梦授权",
  paused: "已暂停",
  failed: "导入停下了",
  creating_unknown: "新建项目的结果待核对",
  done: "已导入即梦画布",
};

const videoLabel: Record<JimengVideoState, string> = {
  unchecked: "还没查过",
  idle: "还没在即梦点生成",
  generating: "排队或生成中",
  failed: "即梦生成失败，请在即梦网页查看原因",
  outdated: "视频是按旧分镜生成的，请在即梦重新生成",
  done: "已取回",
};

/**
 * 一键导入即梦画布。视频画板和创作对话共用这个组件，授权、进度和继续都一样。
 * 只有即梦登录所属的账号能看到。
 */
export function JimengCanvasPanel({
  projectId,
  version,
  dirty = false,
  onLocate,
  onCollected,
}: {
  projectId: string;
  version?: number;
  dirty?: boolean;
  onLocate?: (cardId: string) => void;
  /** 取回一轮结束，画板需要重新读取候选。 */
  onCollected?: () => void;
}) {
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/jimeng-canvas`;
  const client = useQueryClient();
  const queryKey = ["jimeng-canvas", projectId];
  const query = useQuery({
    queryKey: [...queryKey, version],
    retry: false,
    queryFn: () => request<JimengCanvasCheck>(endpoint),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const check = query.data;
  const progress = check?.available ? check.progress : undefined;
  const status = progress?.status;

  const send = async (action: "start" | "step" | "stop" | "renew") => {
    setBusy(action !== "step");
    try {
      const next = await request<JimengCanvasCheck>(endpoint, { action });
      client.setQueryData([...queryKey, version], next);
      setError("");
      return true;
    } catch (cause) {
      setError(messageOf(cause));
      return false;
    } finally {
      setBusy(false);
    }
  };

  // 逐段取回。停下时记住位置，授权后从这一段继续。
  const [collecting, setCollecting] = useState("");
  const [needsLogin, setNeedsLogin] = useState(false);
  const resumeAt = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const imported =
    check?.available === true
      ? check.clips.filter((clip) => clip.video !== undefined)
      : [];
  const collect = async (from: number) => {
    setError("");
    setNeedsLogin(false);
    const failures: string[] = [];
    for (let index = from; index < imported.length; index++) {
      if (!mounted.current) return;
      const clip = imported[index];
      setCollecting(`${index + 1}/${imported.length} · ${clip.key}`);
      try {
        const next = await request<JimengCanvasCheck>(endpoint, {
          action: "collect",
          cardId: clip.cardId,
        });
        client.setQueryData([...queryKey, version], next);
        const issue = next.available ? next.collectIssue : undefined;
        if (issue?.login) {
          resumeAt.current = index;
          setNeedsLogin(true);
          break;
        }
        if (issue) failures.push(`${clip.key}：${issue.message}`);
      } catch (cause) {
        failures.push(`${clip.key}：${messageOf(cause)}`);
        break;
      }
      if (index + 1 < imported.length)
        await new Promise((resolve) => setTimeout(resolve, 1_200));
    }
    if (!mounted.current) return;
    setCollecting("");
    setError(failures.join("\n"));
    onCollected?.();
  };

  // 逐步推进。出错后放慢重试，别的页面正在写入时服务端只返回进度。
  const running = status === "running";
  useEffect(() => {
    if (!running) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const advance = async () => {
      let wait = 1_200;
      try {
        const next = await request<JimengCanvasCheck>(endpoint, {
          action: "step",
        });
        if (!active) return;
        client.setQueryData(["jimeng-canvas", projectId, version], next);
        setError("");
      } catch (cause) {
        if (!active) return;
        setError(messageOf(cause));
        wait = 10_000;
      }
      timer = setTimeout(advance, wait);
    };
    timer = setTimeout(advance, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [running, client, endpoint, projectId, version]);

  // 读取失败时不知道是否有权限，不显示入口。
  if (!check?.available) return null;
  const blocked = check.clips.filter((clip) =>
    clip.issues.some((issue) => issue.level === "block")
  );
  const listed = check.clips.filter((clip) => clip.issues.length);
  const primary =
    status === "done" || status === "creating_unknown" || running
      ? undefined
      : status
        ? "继续导入"
        : "导入即梦画布";

  return (
    <section
      aria-label="导入即梦画布"
      className="border-border bg-card space-y-3 rounded-xl border p-4 text-sm"
    >
      <h2 className="font-semibold">导入即梦画布</h2>
      <p className="text-muted-foreground text-xs">
        只导入剧本、素材图和分镜，不生成视频，不扣积分。导入后在即梦网页上点生成，再回来取回视频。
      </p>
      <p role="status" className={blocked.length ? "text-destructive" : ""}>
        {!check.clips.length
          ? "还没有视频卡片。"
          : blocked.length
            ? `${check.clips.length} 段里有 ${blocked.length} 段需要先处理。`
            : `${check.clips.length} 段的素材和时长都已核对。`}
      </p>
      {dirty && (
        <p className="text-muted-foreground text-xs">
          这里用的是已保存的版本，请先保存画板再导入。
        </p>
      )}
      {progress && (
        <div className="space-y-2">
          <p aria-live="polite">
            <strong>{headline[progress.status]}</strong> · {progress.done}/
            {progress.total}
            {running && progress.next ? ` · ${progress.next}` : ""}
          </p>
          <progress
            aria-label="导入进度"
            className="h-2 w-full"
            value={progress.done}
            max={progress.total}
          />
          {progress.message && <p>{progress.message}</p>}
          {progress.notes.length > 0 && (
            <ul className="text-muted-foreground space-y-1 text-xs">
              {progress.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {status === "needs_login" ? (
        <JimengLogin onReady={() => void send("start")} />
      ) : needsLogin ? (
        <JimengLogin onReady={() => void collect(resumeAt.current)} />
      ) : (
        !running && !collecting && <JimengLogin idle />
      )}
      {error && (
        <p
          role="alert"
          className="text-destructive text-xs whitespace-pre-line"
        >
          {error}
        </p>
      )}
      {progress?.url && (
        <Button asChild className="min-h-10 w-full">
          <a href={progress.url} target="_blank" rel="noopener noreferrer">
            打开即梦画布
          </a>
        </Button>
      )}
      {imported.length > 0 && !running && (
        <div className="space-y-2">
          <Button
            variant="outline"
            className="min-h-10 w-full"
            disabled={busy || !!collecting || needsLogin}
            onClick={() => void collect(0)}
          >
            {collecting ? `正在取回 ${collecting}` : "取回视频"}
          </Button>
          <p className="text-muted-foreground text-xs">
            在即梦生成好一条就能取一条，排队中的下次再取。只下载，不重新生成，不扣积分。取回后在视频画板里审片和采用。
          </p>
          {imported.some((clip) => clip.video !== "unchecked") && (
            <ul
              aria-label="各段取回情况"
              className="max-h-60 space-y-1 overflow-y-auto text-xs"
            >
              {imported.map((clip) => (
                <li key={clip.cardId}>
                  {clip.key} · {videoLabel[clip.video!]}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {primary && status !== "needs_login" && (
        <Button
          className="min-h-10 w-full"
          variant={progress?.url ? "outline" : "default"}
          disabled={busy || !!collecting || dirty || !check.ready}
          onClick={() => void send("start")}
        >
          {primary}
        </Button>
      )}
      {running && (
        <Button
          variant="outline"
          className="min-h-10 w-full"
          disabled={busy}
          onClick={() => void send("stop")}
        >
          暂停
        </Button>
      )}
      {(status === "creating_unknown" || status === "failed") && (
        <Button
          variant="outline"
          className="min-h-10 w-full"
          disabled={busy || dirty || !check.ready}
          onClick={() => {
            if (
              window.confirm(
                "会在即梦新建一个项目，从头导入。原来的即梦项目不会被删除。确定吗？"
              )
            )
              void send("renew");
          }}
        >
          重新新建即梦项目
        </Button>
      )}
      {listed.length > 0 && (
        <ul className="max-h-80 space-y-3 overflow-y-auto">
          {listed.map((clip) => {
            const name = `${clip.key} · ${clip.title || "未命名"} · ${clip.duration} 秒`;
            return (
              <li key={clip.cardId}>
                {onLocate ? (
                  <button
                    type="button"
                    className="min-h-9 text-left font-medium underline-offset-4 hover:underline"
                    onClick={() => onLocate(clip.cardId)}
                  >
                    {name}
                  </button>
                ) : (
                  <p className="font-medium">{name}</p>
                )}
                <ul className="space-y-1 text-xs">
                  {clip.issues.map((issue) => (
                    <li
                      key={issue.message}
                      className={
                        issue.level === "block"
                          ? "text-destructive"
                          : "text-muted-foreground"
                      }
                    >
                      {issue.level === "block" ? "需处理：" : "提示："}
                      {issue.message}
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** 即梦授权。链接约 10 分钟过期，过期、被拒绝和服务器故障分开说明。 */
function JimengLogin({
  idle = false,
  onReady,
}: {
  /** 没有在等授权时，先由作者主动检查登录状态。 */
  idle?: boolean;
  onReady?: () => void;
}) {
  const [auth, setAuth] = useState<JimengAuth | undefined>(
    idle ? undefined : { state: "needed" }
  );
  const [busy, setBusy] = useState(false);

  const inspect = async () => {
    setBusy(true);
    try {
      setAuth(await request<JimengAuth>("/api/jimeng-auth"));
    } catch (cause) {
      setAuth({ state: "fault", message: messageOf(cause) });
    } finally {
      setBusy(false);
    }
  };

  const begin = async (restart: boolean) => {
    setBusy(true);
    try {
      const next = await request<JimengAuth>("/api/jimeng-auth", { restart });
      setAuth(next);
      if (next.state === "ok") onReady?.();
    } catch (cause) {
      setAuth({ state: "fault", message: messageOf(cause) });
    } finally {
      setBusy(false);
    }
  };

  const waiting = auth?.state === "waiting";
  useEffect(() => {
    if (!waiting) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await request<JimengAuth>("/api/jimeng-auth?waiting");
        if (!active) return;
        if (next.state === "ok") {
          setAuth(next);
          onReady?.();
          return;
        }
        // 续等结果不带链接，保留页面上已有的。网络抖动也不丢掉链接。
        if (next.state !== "waiting" && next.state !== "fault") {
          setAuth(next);
          return;
        }
      } catch {
        // 授权仍在进行，下一轮再查。
      }
      if (active) timer = setTimeout(poll, 3_000);
    };
    timer = setTimeout(poll, 3_000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // onReady 每次渲染都会变，只在开始等待时建立轮询。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  if (!auth)
    return (
      <button
        type="button"
        className="min-h-9 text-xs underline"
        disabled={busy}
        onClick={() => void inspect()}
      >
        {busy ? "正在检查…" : "检查即梦登录"}
      </button>
    );
  if (auth.state === "ok")
    return <p>{idle ? "即梦登录正常。" : "授权成功，正在继续。"}</p>;
  if (auth.state === "waiting")
    return (
      <div className="space-y-2">
        <Button asChild className="min-h-10 w-full">
          <a href={auth.url} target="_blank" rel="noopener noreferrer">
            去即梦授权
          </a>
        </Button>
        <p className="text-muted-foreground text-xs">
          {auth.expiresAt &&
            `链接 ${new Date(auth.expiresAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} 前有效。`}
          在即梦页面确认后回到这里，会自动继续。
        </p>
        <button
          type="button"
          className="min-h-9 text-xs underline"
          disabled={busy}
          onClick={() => void begin(true)}
        >
          换一条新链接
        </button>
      </div>
    );
  const text = {
    needed: "即梦需要重新授权，授权后会从停下的地方继续。",
    expired: "授权链接已过期，请换一条新的。",
    denied: "授权没有通过。需要继续时，请重新授权。",
    fault: auth.state === "fault" ? auth.message : "",
  }[auth.state];
  return (
    <div className="space-y-2">
      <p>{text}</p>
      <Button
        className="min-h-10 w-full"
        disabled={busy}
        onClick={() =>
          void begin(auth.state === "expired" || auth.state === "denied")
        }
      >
        {busy
          ? "正在获取链接…"
          : auth.state === "fault"
            ? "重试"
            : auth.state === "expired"
              ? "换一条新链接"
              : "重新授权"}
      </Button>
    </div>
  );
}
