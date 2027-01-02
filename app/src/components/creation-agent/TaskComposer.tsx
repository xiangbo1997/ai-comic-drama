"use client";

import type { CreationTurn, TaskMessage } from "@/lib/creation-conversation";
import { useEffect, useRef, useState, type RefObject } from "react";

type Mode = TaskMessage["mode"];
type Draft = {
  turnId: string;
  episode?: number;
  message: string;
  mode?: Mode;
  requestId?: string;
};

function readDraft(key: string): Draft | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof value?.message === "string" && typeof value.turnId === "string")
      return value;
  } catch {
    // 禁用会话存储时仍可在当前页面编辑草稿。
  }
}

export function TaskComposer({
  scope,
  turn,
  turns,
  input,
  refresh,
  reading,
  blocked,
  send,
}: {
  scope: string;
  turn?: CreationTurn;
  turns: CreationTurn[];
  input: RefObject<HTMLTextAreaElement | null>;
  refresh: () => void;
  reading: boolean;
  blocked: boolean;
  send: (data: {
    message: string;
    requestId: string;
    during: { turnId: string; mode: Mode };
  }) => Promise<unknown>;
}) {
  // 任务中的提问和补充绝不能在任务结束后变成一条可执行的制作指令。
  const key = scope + ":during";
  const [draft, setDraft] = useState(() => readDraft(key));
  const [error, setError] = useState("");
  const [sending, setSending] = useState<Mode>();
  const sendingRef = useRef(false);
  const [ack, setAck] = useState<{ id: string; turnId: string; mode: Mode }>();
  const episode = turn?.during?.storyboardEpisode;
  const messages = turn?.messages ?? [];
  const known = (id?: string) =>
    id && turns.some((item) => item.messages?.some((m) => m.id === id));
  const received = known(draft?.requestId);
  // 浏览器丢失发送回执时，以轮询查到的消息为准，刷新也不重投。
  useEffect(() => {
    if (!received) return;
    try {
      sessionStorage.removeItem(key);
    } catch {
      // 禁用会话存储时仍可查看后台回执。
    }
  }, [received, key]);
  const waiting =
    ack && ack.turnId === turn?.id && !known(ack.id) ? ack.mode : undefined;
  const answering =
    waiting === "ask" ||
    messages.some((m) => m.state === "queued" || m.state === "answering");
  const retained =
    draft &&
    !received &&
    (draft.turnId !== turn?.id ||
      (draft.episode !== undefined && draft.episode !== episode));
  const text = retained || received ? "" : (draft?.message ?? "");
  const message = text.trim();
  const remaining = Math.min(
    600,
    2400 -
      messages.reduce(
        (n, m) => n + (m.mode === "supplement" ? m.message.length : 0),
        0
      )
  );
  const full = messages.length >= 20;
  const disabled = blocked || !!sending || !message || full;
  function save(value?: Draft) {
    setDraft(value);
    setError("");
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value));
      else sessionStorage.removeItem(key);
    } catch {
      // 发送不依赖浏览器存储。
    }
  }
  async function submit(mode: Mode) {
    if (!turn || disabled || sendingRef.current) return;
    const requestId =
      draft?.mode === mode && draft.requestId
        ? draft.requestId
        : crypto.randomUUID();
    sendingRef.current = true;
    setSending(mode);
    save({ turnId: turn.id, episode, message: text, mode, requestId });
    try {
      await send({ message, requestId, during: { turnId: turn.id, mode } });
      save();
      setAck({ id: requestId, turnId: turn.id, mode });
    } catch (cause) {
      setError(
        cause instanceof Error &&
          !(cause instanceof TypeError) &&
          cause.name !== "TimeoutError"
          ? cause.message
          : "暂未收到回执。请刷新进度，或用原操作重试。"
      );
    } finally {
      sendingRef.current = false;
      setSending(undefined);
      refresh();
    }
  }

  return (
    <>
      {retained && (
        <details className="text-sm text-amber-200">
          <summary className="cursor-pointer py-1">
            原任务已结束或切换，查看保留的草稿
          </summary>
          <p className="max-h-16 overflow-y-auto wrap-anywhere whitespace-pre-wrap select-text">
            {draft.message}
          </p>
          <button
            type="button"
            disabled={!!sending}
            className="py-2 underline"
            onClick={() => save()}
          >
            清除草稿
          </button>
        </details>
      )}
      {turn && (
        <div className="space-y-1 text-sm">
          <div className="flex items-center justify-between gap-1 text-xs text-zinc-300">
            <div>
              <p>提问只讨论，可能产生文字费用</p>
              {episode && <p>补充只影响下一段及后续分镜</p>}
            </div>
            <button
              type="button"
              disabled={reading || blocked}
              aria-busy={reading}
              onClick={() => {
                document
                  .getElementById("director-turn-" + turn.id)
                  ?.scrollIntoView({ block: "start" });
                refresh();
              }}
              className="min-h-8 shrink-0 text-sky-200 disabled:opacity-60"
            >
              {reading ? "正在刷新…" : "刷新进度"}
            </button>
          </div>
          <textarea
            ref={input}
            value={text}
            readOnly={!!sending}
            rows={2}
            maxLength={2000}
            aria-label="任务中发消息"
            placeholder={
              episode
                ? "可以提问，也可以补充下一段起的拍法…"
                : "任务进行中，可以继续问导演…"
            }
            className="block w-full resize-none rounded-lg border border-zinc-700 bg-[#101318] px-3 py-2 text-base text-white"
            onChange={(event) =>
              save(
                event.target.value
                  ? { turnId: turn.id, episode, message: event.target.value }
                  : undefined
              )
            }
          />
          {error && !received && (
            <p role="alert" className="text-red-300">
              {error}
            </p>
          )}
          {waiting && (
            <p role="status" className="text-sky-200">
              消息已收到，正在读取回执…
            </p>
          )}
          {full ? (
            <p role="status">本次任务已收满 20 条消息，可继续查看进度。</p>
          ) : (
            episode &&
            message.length > remaining && (
              <p role="status">
                本次最多还能补充 {Math.max(0, remaining)} 字，提问可用 2000 字。
              </p>
            )
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={disabled || answering}
              aria-busy={sending === "ask" || answering}
              className="min-h-11 flex-1 rounded-lg bg-sky-300 px-2 font-medium whitespace-nowrap text-zinc-950 disabled:opacity-60"
              onClick={() => void submit("ask")}
            >
              {sending === "ask"
                ? "正在提问…"
                : answering
                  ? "导演回答中…"
                  : "问导演"}
            </button>
            {episode && (
              <button
                type="button"
                disabled={disabled || message.length > remaining}
                aria-busy={sending === "supplement"}
                className="min-h-11 grow rounded-lg border border-sky-600 px-2 font-medium text-sky-100 disabled:opacity-60"
                onClick={() => void submit("supplement")}
              >
                {sending === "supplement"
                  ? "正在发送补充…"
                  : `补充第 ${episode} 集后续分镜`}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
