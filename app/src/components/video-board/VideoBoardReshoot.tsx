"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

type Request = {
  operationId: string;
  expectedVersion: number;
  cardIds: string[];
  reshoot: {
    sourceResultId: string;
    startMs: number;
    endMs: number;
    prompt: string;
  };
};

export function VideoBoardReshoot({
  endpoint,
  cardId,
  resultId,
  duration,
  disabled,
  prepare,
  onSubmitted,
}: {
  endpoint: string;
  cardId: string;
  resultId: string;
  duration: number;
  disabled: boolean;
  prepare: () => Promise<number>;
  onSubmitted: () => void;
}) {
  const key = `video-board-reshoot/${endpoint}/${resultId}`;
  const [start, setStart] = useState("0");
  const [end, setEnd] = useState(String(Math.min(3, duration)));
  const [prompt, setPrompt] = useState("");
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<Request | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const submitting = useRef(false);

  function changeDraft(field: "start" | "end" | "prompt", value: string) {
    const next = { start, end, prompt, [field]: value };
    setStart(next.start);
    setEnd(next.end);
    setPrompt(next.prompt);
    try {
      sessionStorage.setItem(key + "/draft", JSON.stringify(next));
    } catch {
      /* 本机存储不可用时保留当前输入。 */
    }
  }
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const request = JSON.parse(
          sessionStorage.getItem(key) ?? "null"
        ) as Request | null;
        if (request?.reshoot.sourceResultId !== resultId) {
          const draft = JSON.parse(
            sessionStorage.getItem(key + "/draft") ?? "null"
          );
          if (
            draft &&
            typeof draft.prompt === "string" &&
            typeof draft.start === "string" &&
            typeof draft.end === "string"
          ) {
            setStart(draft.start);
            setEnd(draft.end);
            setPrompt(draft.prompt);
          }
          return;
        }
        setSaved(request);
        setStart(String(request.reshoot.startMs / 1000));
        setEnd(String(request.reshoot.endMs / 1000));
        setPrompt(request.reshoot.prompt);
      } catch {
        // 浏览器可能禁用会话存储，当前页仍可查询原任务。
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [key, resultId]);

  async function submit() {
    if (submitting.current) return;
    const startMs = Math.round(Number(start) * 1000);
    const endMs = Math.round(Number(end) * 1000);
    if (
      !saved &&
      (!start ||
        !end ||
        startMs < 0 ||
        endMs - startMs < 100 ||
        endMs - startMs > 15000 ||
        !prompt.trim())
    ) {
      setError("请选择 0.1–15 秒的区间，并填写这段要重拍的内容。");
      return;
    }
    submitting.current = true;
    setPending(true);
    setNotice("");
    setError("");
    try {
      const request = saved ?? {
        operationId: crypto.randomUUID(),
        expectedVersion: await prepare(),
        cardIds: [cardId],
        reshoot: {
          sourceResultId: resultId,
          startMs,
          endMs,
          prompt: prompt.trim(),
        },
      };
      setSaved(request);
      try {
        sessionStorage.setItem(key, JSON.stringify(request));
      } catch {}
      const response = await fetch(`${endpoint}/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      const body = await response.json().catch(() => null);
      if (response.ok || (response.status < 500 && body?.error)) {
        setSaved(null);
        try {
          sessionStorage.removeItem(key);
          if (response.ok) sessionStorage.removeItem(key + "/draft");
        } catch {}
      }
      if (!response.ok)
        throw new Error(body?.error ?? "提交回执未确认，请用原请求重新核对。");
      setNotice("区间重拍已提交，完成后可在生成历史预览新候选。");
      onSubmitted();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "区间重拍提交未确认，请用原请求重新核对。"
      );
    } finally {
      setPending(false);
      submitting.current = false;
    }
  }

  return (
    <details
      className="border-border rounded border p-3 text-sm"
      open={saved ? true : undefined}
    >
      <summary className="cursor-pointer">重拍视频区间</summary>
      <div className="mt-3 space-y-3">
        <p className="text-muted-foreground">
          从上方播放器获取区间时间。新候选使用重拍画面和原片音轨，生成按所选模型计费。
        </p>
        <div className="grid grid-cols-2 gap-2">
          <label>
            开始（秒）
            <input
              className="bg-background mt-1 min-h-10 w-full rounded border p-2"
              type="number"
              min={0}
              step={0.001}
              value={start}
              disabled={pending || !!saved}
              onChange={(event) => changeDraft("start", event.target.value)}
            />
          </label>
          <label>
            结束（秒）
            <input
              className="bg-background mt-1 min-h-10 w-full rounded border p-2"
              type="number"
              min={0.1}
              step={0.001}
              value={end}
              disabled={pending || !!saved}
              onChange={(event) => changeDraft("end", event.target.value)}
            />
          </label>
        </div>
        <label className="block">
          区间重拍提示词
          <textarea
            className="bg-background mt-1 min-h-20 w-full rounded border p-2"
            value={prompt}
            maxLength={4000}
            disabled={pending || !!saved}
            onChange={(event) => changeDraft("prompt", event.target.value)}
          />
        </label>
        <Button
          type="button"
          size="sm"
          disabled={pending || (disabled && !saved)}
          onClick={() => void submit()}
        >
          {pending
            ? saved
              ? "正在提交区间重拍…"
              : "正在保存重拍输入…"
            : saved
              ? "核对原重拍提交"
              : disabled
                ? "等待当前候选完成"
                : "生成并拼回所选区间"}
        </Button>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
      </div>
    </details>
  );
}
