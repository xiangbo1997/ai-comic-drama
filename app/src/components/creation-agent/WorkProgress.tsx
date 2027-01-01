import { Check } from "lucide-react";
import type { workSteps, WorkStep } from "@/lib/work-progress";

const mark = {
  done: "border-emerald-400 bg-emerald-400 text-zinc-950",
  now: "border-sky-300 bg-sky-300 text-zinc-950",
  todo: "border-zinc-600 text-zinc-400",
};
const word = { done: "已完成", now: "正在做", todo: "未开始" };

/** 页面唯一的进度线。只显示，不放按钮。 */
export function WorkProgress({
  steps,
  labels,
  episode,
}: {
  steps: ReturnType<typeof workSteps>;
  labels: Record<WorkStep, string>;
  episode?: string;
}) {
  return (
    <section
      aria-label="作品进度"
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      {episode && <p className="text-sm font-medium">{episode}</p>}
      <ol className="flex min-w-0 flex-1 basis-72 items-start">
        {steps.map(({ type, state }, i) => (
          <li
            key={type}
            aria-current={state === "now" ? "step" : undefined}
            className="relative flex flex-1 flex-col items-center gap-1 text-center"
          >
            {i > 0 && (
              <span
                aria-hidden
                className={`absolute top-3 right-1/2 h-0.5 w-full ${state === "todo" ? "bg-zinc-700" : "bg-emerald-400/70"}`}
              />
            )}
            <span
              aria-hidden
              className={`relative z-10 flex size-6 items-center justify-center rounded-full border text-xs font-semibold ${mark[state]} ${state === "todo" ? "bg-[#101318]" : ""}`}
            >
              {state === "done" ? <Check size={14} strokeWidth={3} /> : i + 1}
            </span>
            <span
              className={`text-xs sm:text-sm ${state === "now" ? "font-semibold text-sky-200" : state === "done" ? "text-zinc-200" : "text-zinc-400"}`}
            >
              {labels[type]}
              <span className="sr-only">，{word[state]}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
