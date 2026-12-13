import { useState } from "react";
import { readWritingPlanDeviations } from "@/lib/screenplay/plan-deviation";
import type { WritingArtifactSnapshot } from "@/lib/screenplay/types";
import { WritingActionButton } from "./WritingActionButton";
import { WRITING_BUTTON } from "./writing-api";

const fields = { actorId: "行动人物", object: "关键物件", outcome: "事件结果" };

export function WritingPlanDeviations({
  candidate,
  planRevisionId,
  blocked,
  onAccept,
}: {
  candidate: WritingArtifactSnapshot["candidate"];
  planRevisionId?: string;
  blocked: boolean;
  onAccept: (candidateRevisionId: string, eventId: string) => Promise<unknown>;
}) {
  const [pending, setPending] = useState("");
  const [selected, setSelected] = useState("");
  const all = readWritingPlanDeviations(candidate);
  if (!all.length || !candidate) return null;
  const isCurrent = all.every((item) => item.planRevisionId === planRevisionId);
  const events = [...new Set(all.map(({ eventId }) => eventId))];
  return (
    <section
      className="border-border space-y-3 rounded-xl border p-4 text-sm"
      aria-label="待确认的剧情偏差"
    >
      <h3 className="font-medium">待确认的剧情偏差</h3>
      <p>
        {isCurrent
          ? "这份分集候选与当前规划不同。采用建议会写入新的规划版本，并触发规划复审。"
          : "规划已更新，请按新版本重新生成分集。"}
      </p>
      {events.map((eventId) => (
        <div key={eventId} className="space-y-2 rounded-lg border p-3">
          <p>事件 {eventId}</p>
          {all
            .filter((item) => item.eventId === eventId)
            .map((item) => (
              <dl key={item.field} className="space-y-1 text-xs">
                <dt>{fields[item.field]}</dt>
                <dd>规划设定 · {item.before || "无"}</dd>
                <dd>候选建议 · {item.after || "无"}</dd>
                {item.evidence && (
                  <dd className="text-muted-foreground">
                    候选原句 · {item.evidence}
                  </dd>
                )}
              </dl>
            ))}
          {selected === eventId ? (
            <div className="flex flex-wrap gap-2">
              <WritingActionButton
                className={WRITING_BUTTON}
                disabled={blocked || !isCurrent || !!pending}
                pending={pending === eventId}
                pendingLabel="正在更新规划…"
                onClick={async () => {
                  setPending(eventId);
                  try {
                    await onAccept(candidate.revisionId, eventId);
                  } finally {
                    setPending("");
                  }
                }}
              >
                确认并写入规划
              </WritingActionButton>
              <button
                type="button"
                className={WRITING_BUTTON}
                disabled={!!pending}
                onClick={() => setSelected("")}
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              className={WRITING_BUTTON}
              disabled={blocked || !isCurrent || !!pending}
              onClick={() => setSelected(eventId)}
            >
              采用此事件变更
            </button>
          )}
        </div>
      ))}
    </section>
  );
}
