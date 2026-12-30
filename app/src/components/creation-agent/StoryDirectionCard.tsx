"use client";
import { useState } from "react";
import {
  angleFields,
  StoryAngleZ,
  type StoryAngle,
  updateAngleMessage,
} from "@/lib/story-proposal";

const fields = Object.keys(angleFields) as (keyof typeof angleFields)[];
function inputs(angle?: StoryAngle) {
  return {
    world: angle?.world.join("、") ?? "",
    conflict: angle?.conflict.join("、") ?? "",
    payoff: angle?.payoff.join("、") ?? "",
    avoid: angle?.avoid.join("、") ?? "",
  };
}
function split(value: string) {
  return [
    ...new Set(
      value
        .split(/[、,，\n]/u)
        .map((t) => t.trim())
        .filter(Boolean)
    ),
  ];
}
export function StoryDirectionCard({
  angle,
  structured,
  disabled,
  activeMessage,
  pendingAngle,
  submit,
}: {
  angle?: StoryAngle;
  structured: boolean;
  disabled: boolean;
  activeMessage: string;
  pendingAngle?: StoryAngle;
  submit: (angle?: StoryAngle) => void;
}) {
  const [editing, setEditing] = useState(!!pendingAngle);
  const [draft, setDraft] = useState(() => inputs(pendingAngle ?? angle));
  const updating = activeMessage === updateAngleMessage;
  const parsed = StoryAngleZ.safeParse({
    world: split(draft.world),
    conflict: split(draft.conflict),
    payoff: split(draft.payoff),
    avoid: split(draft.avoid),
    source: "author",
  });
  const changed =
    JSON.stringify(inputs(parsed.data)) !== JSON.stringify(inputs(angle));
  return (
    <div className="mt-3 min-w-0 space-y-3 text-sm">
      {structured &&
        (editing || updating ? (
          <div className="space-y-2 rounded-lg border p-3">
            <p>
              用顿号分隔，每类最多 6 个标签，每个最多 60
              字。清空可删除。更新后再决定是否开写。
            </p>
            {fields.map((key) => (
              <label key={key} className="block">
                <span>{angleFields[key]}</span>
                <input
                  aria-label={angleFields[key]}
                  value={draft[key]}
                  disabled={disabled}
                  className="mt-1 block min-h-10 w-full min-w-0 rounded-md border bg-transparent px-2"
                  onChange={(event) =>
                    setDraft({ ...draft, [key]: event.target.value })
                  }
                />
              </label>
            ))}
            {!parsed.success && (
              <p role="alert">标签过多或过长，请精简后更新。</p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={disabled || !parsed.success || !changed}
                aria-busy={updating}
                className="min-h-11 rounded-lg border px-3 disabled:opacity-60"
                onClick={() => {
                  if (parsed.success) submit(parsed.data);
                }}
              >
                {updating ? "正在更新故事方案…" : "更新故事方案"}
              </button>
              <button
                type="button"
                disabled={disabled}
                className="min-h-11 px-3"
                onClick={() => {
                  setDraft(inputs(angle));
                  setEditing(false);
                }}
              >
                取消调整
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            {fields.map((key) =>
              angle?.[key].length ? (
                <div key={key} className="flex flex-wrap items-center gap-2">
                  <span>{angleFields[key]}</span>
                  {angle[key].map((value, i) => (
                    <button
                      type="button"
                      key={i}
                      disabled={disabled}
                      className="min-h-9 max-w-full rounded-full border px-3 [overflow-wrap:anywhere]"
                      onClick={() => setEditing(true)}
                    >
                      {value}
                    </button>
                  ))}
                </div>
              ) : null
            )}
            <button
              type="button"
              disabled={disabled}
              className="min-h-10 underline"
              onClick={() => setEditing(true)}
            >
              调整故事方向
            </button>
          </div>
        ))}
      <button
        type="button"
        className="bg-primary text-primary-foreground min-h-11 rounded-lg px-4 py-2 font-medium disabled:opacity-60"
        disabled={disabled || editing || updating}
        onClick={() => submit()}
      >
        {activeMessage === "按这个写成剧本"
          ? "正在提交剧本写作…"
          : "按这个写成剧本"}
      </button>
    </div>
  );
}
