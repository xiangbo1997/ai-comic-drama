"use client";

import { useEffect, useId, useState } from "react";
import { Check, ChevronDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  canvasChoiceNotice,
  choiceLabel,
  choiceNotice,
  formatChoiceReply,
  type ChoiceReply,
  type CreationQuestion,
} from "@/lib/creation-choices";

type Answer = string | number | null;
type Props = {
  turnId: string;
  draftKey: string;
  questions: CreationQuestion[];
  initial?: ChoiceReply;
  canvas?: boolean;
  acceptsRequest?: boolean;
  busy?: "submitting" | "processing";
  disabled: boolean;
  error?: string;
  onSubmit: (message: string, reply: ChoiceReply) => void;
};

function restore(
  key: string,
  questions: CreationQuestion[],
  initial?: ChoiceReply
): Answer[] {
  let draft: unknown;
  try {
    draft = JSON.parse(sessionStorage.getItem(key) ?? "null");
  } catch {
    // 关闭浏览器存储时也能填写并提交。
  }
  const values = Array.isArray(draft) ? draft : initial?.answers;
  return questions.map(({ options }, i) => {
    const v: unknown = values?.[i];
    if (typeof v === "string" && v.length <= 600) return v;
    if (typeof v === "number" && Number.isInteger(v) && options[v]) return v;
    return options.length ? null : "";
  });
}

export function CreationChoices({
  turnId,
  draftKey,
  questions,
  initial,
  canvas,
  acceptsRequest,
  busy,
  disabled,
  error,
  onSubmit,
}: Props) {
  const id = useId();
  const [answers, setAnswers] = useState(() =>
    restore(draftKey, questions, initial)
  );
  const [edits, setEdits] = useState(() =>
    answers.map((a) => (typeof a === "string" ? a : ""))
  );
  const blocked = disabled || !!busy;
  const complete = answers.filter(
    (a) => typeof a === "number" || a?.trim()
  ).length;
  const values = answers.map((a) =>
    typeof a === "string" ? a.trim() : (a ?? "")
  );
  const selected =
    questions.length === 1 && typeof answers[0] === "number"
      ? questions[0].options[answers[0]]
      : undefined;
  const action =
    selected && typeof selected !== "string" && selected.optionId
      ? selected
      : undefined;
  const asMessage =
    !!acceptsRequest && answers.length === 1 && typeof answers[0] === "string";
  const message = formatChoiceReply(questions, values);
  const select = (index: number, value: string | number) => {
    const next = answers.map((a, i) => (i === index ? value : a));
    setAnswers(next);
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(next));
    } catch {
      /* 本页仍可提交 */
    }
  };
  useEffect(() => {
    if (busy === "processing") {
      try {
        sessionStorage.removeItem(draftKey);
      } catch {
        /* 存储不可用 */
      }
    }
  }, [busy, draftKey]);
  return (
    <details
      className="group/choices mb-3 min-w-0 rounded-xl border border-sky-800/60 bg-[#171d25]"
      open
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-3 font-medium text-sky-100">
        <span className="flex-1">创作选择</span>
        <span className="text-xs font-normal text-zinc-300">
          {complete} / {questions.length} 已答
        </span>
        <ChevronDown className="group-open/choices:rotate-180" size={16} />
      </summary>
      <form
        className="space-y-4 border-t border-zinc-700/70 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!blocked && message)
            onSubmit(message, {
              turnId,
              answers: values,
              ...(asMessage && { asMessage: true as const }),
              ...(action && { optionId: action.optionId }),
            });
        }}
      >
        {questions.map(({ question, options }, i) => (
          <fieldset key={i} disabled={blocked} className="min-w-0 space-y-2">
            <legend className="mb-2 font-semibold text-zinc-50">
              <span aria-hidden="true">{i + 1}. </span>
              <span>{question}</span>
            </legend>
            {options.map((option, j) => {
              const label = choiceLabel(option);
              const detail = typeof option === "string" ? undefined : option;
              return (
                <label
                  key={j}
                  className="flex min-h-11 cursor-pointer items-start gap-2 rounded-lg border border-zinc-700 px-3 py-2.5 focus-within:ring-2 focus-within:ring-sky-300 has-checked:border-sky-400 has-checked:bg-sky-400/10"
                >
                  <input
                    type="radio"
                    className="mt-1 size-4 shrink-0 accent-sky-300"
                    name={id + i}
                    checked={answers[i] === j}
                    onChange={() => select(i, j)}
                    aria-label={label}
                    aria-describedby={
                      detail?.description
                        ? id + "-desc-" + i + "-" + j
                        : undefined
                    }
                  />
                  <span className="min-w-0">
                    <span className="font-medium">{label}</span>
                    {detail?.recommended && (
                      <span className="ml-1 rounded bg-sky-900/70 px-1.5 py-0.5 text-xs text-sky-200">
                        推荐
                      </span>
                    )}
                    {detail?.description && (
                      <span
                        id={id + "-desc-" + i + "-" + j}
                        className="mt-1 block text-[13px] leading-5 text-zinc-300"
                      >
                        {detail.description}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
            {options.length > 0 && (
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-zinc-700 px-3 py-2 focus-within:ring-2 focus-within:ring-sky-300 has-checked:border-sky-400 has-checked:bg-sky-400/10">
                <input
                  className="size-4 accent-sky-300"
                  type="radio"
                  name={id + i}
                  checked={typeof answers[i] === "string"}
                  onChange={() => select(i, edits[i])}
                />
                {acceptsRequest ? "自己填写或另提要求" : "自己填写"}
              </label>
            )}
            {typeof answers[i] === "string" && (
              <textarea
                className="block w-full resize-y rounded-md border border-zinc-600 bg-[#101318] p-2 text-base text-white placeholder:text-zinc-400 md:text-sm"
                rows={2}
                maxLength={600}
                aria-label={question}
                value={edits[i]}
                placeholder="写下你的想法…"
                onChange={(e) => {
                  const value = e.target.value;
                  setEdits(edits.map((a, k) => (i === k ? value : a)));
                  select(i, value);
                }}
              />
            )}
          </fieldset>
        ))}
        <div className="space-y-2">
          <p className="text-xs leading-5 text-zinc-300">
            {asMessage
              ? "明确要求搜索时会查询公开资料，可能产生模型费用。不会改稿、提交制作或确认报价。"
              : canvas
                ? canvasChoiceNotice
                : (choiceNotice(questions) ??
                  (message
                    ? "只提交创作偏好，制作和费用另行确认。"
                    : "请逐题选择或填写，答完再一起提交。"))}
          </p>
          {error && <p className="text-sm text-amber-200">{error}</p>}
          <Button
            type="submit"
            className="min-h-11 w-full bg-sky-300 text-[#101820] hover:bg-sky-200"
            disabled={!message || blocked}
            aria-busy={!!busy}
          >
            {busy ? (
              <Loader2 className="animate-spin" size={16} />
            ) : (
              <Check size={16} />
            )}
            {action
              ? busy
                ? "正在" + action.label + "…"
                : action.label
              : asMessage
                ? busy
                  ? "导演正在处理要求…"
                  : "发送给导演"
                : busy === "processing"
                  ? "正在处理选择…"
                  : busy
                    ? "正在提交选择…"
                    : canvas
                      ? "提交本次写作范围"
                      : "提交选择"}
          </Button>
        </div>
      </form>
    </details>
  );
}
