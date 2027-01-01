import type { VideoCompositionPreflight } from "@/lib/video-composition-preflight";
import type { VideoBoardCard } from "@/lib/video-board";
import { MuseV2PreviewPanel } from "./MuseV2PreviewPanel";

const statusLabels: Record<string, string> = {
  READY: "可继续",
  READY_FOR_PREVIEW: "可预览",
  BLOCKED: "需要处理",
  PREFLIGHT_BLOCKED: "需要处理",
  UNKNOWN: "待核对",
  STALE: "已过期",
  PROCESSING: "处理中",
};

export function preflightStatusLabel(status: string) {
  return statusLabels[status.toUpperCase()] ?? status;
}

function credits(value: number | null | undefined) {
  return value == null ? "积分待核对" : value + " 积分";
}

export function VideoCompositionPreflightPanel({
  preflight,
  cards,
  onLocate,
}: {
  preflight: VideoCompositionPreflight;
  cards: VideoBoardCard[];
  onLocate: (id: string) => void;
}) {
  const { summary, sources, blockers } = preflight;
  const cardIds = new Set(cards.map((card) => card.id));
  const noted = preflight.cards.filter((card) => card.wordingNotes?.length);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <strong>
          清单 v{preflight.manifestRevision} ·{" "}
          {preflightStatusLabel(preflight.status)}
        </strong>
        <p className="text-muted-foreground text-xs">
          {sources.storyboardVersion !== undefined &&
            `分镜 v${sources.storyboardVersion} · `}
          画板 v{sources.boardVersion} · 剪辑 v{sources.timelineVersion}
        </p>
      </div>
      <dl className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        <Metric label="镜头" value={summary.shots} />
        <Metric label="可生成" value={summary.ready} />
        <Metric label="已完成" value={summary.completed} />
        <Metric label="待核对" value={summary.unknown} />
        <Metric label="已过期" value={summary.stale} />
      </dl>
      {cards.length > 0 && (
        <details>
          <summary className="cursor-pointer py-1">
            全部镜头按当前候选数重新生成一次，预计{" "}
            {credits(summary.estimatedCredits)}
          </summary>
          <ul className="mt-2 max-h-48 space-y-1 overflow-auto text-xs">
            {cards.map((card, index) => (
              <li
                key={card.id}
                className="flex items-baseline justify-between gap-2"
              >
                <span className="break-all">
                  {index + 1} · {card.title || "未命名镜头"}
                </span>
                <span className="shrink-0">
                  {credits(preflight.estimatedCreditsByShot?.[card.id])}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {blockers.length ? (
        <div className="border-destructive/30 bg-destructive/5 space-y-2 rounded border p-3">
          <p className="font-medium">有 {blockers.length} 项需要处理</p>
          <ul className="max-h-64 space-y-2 overflow-auto">
            {blockers.map((blocker, index) => {
              const id = blocker.shotId;
              return (
                <li
                  key={index}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0 break-words">
                    <p>{blocker.message}</p>
                    {blocker.action && (
                      <p className="text-muted-foreground text-xs">
                        {blocker.action}
                      </p>
                    )}
                  </div>
                  {id && cardIds.has(id) && (
                    <button
                      type="button"
                      className="text-primary min-h-9 underline"
                      onClick={() => onLocate(id)}
                    >
                      定位镜头卡
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p role="status" className="text-primary">
          已保存的画板通过基础输入预检。
        </p>
      )}
      {noted.length > 0 && (
        <details
          open
          className="space-y-2 rounded border border-amber-500/40 bg-amber-500/5 p-3"
        >
          <summary className="cursor-pointer font-medium">
            {noted.length} 张卡有写法提醒，不影响提交
          </summary>
          <ul className="mt-2 max-h-64 space-y-2 overflow-auto">
            {noted.map((card) => (
              <li
                key={card.id}
                className="flex flex-wrap items-start justify-between gap-2"
              >
                <div className="min-w-0 flex-1 break-words">
                  <p>{card.title || "未命名镜头"}</p>
                  {card.wordingNotes!.map((note) => (
                    <p key={note} className="text-muted-foreground text-xs">
                      {note}
                    </p>
                  ))}
                </div>
                {cardIds.has(card.id) && (
                  <button
                    type="button"
                    className="text-primary min-h-9 underline"
                    onClick={() => onLocate(card.id)}
                  >
                    定位镜头卡
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {preflight.cards
        .filter((card) => card.museV2)
        .map((card) => {
          const boardCard = cards.find((item) => item.id === card.id);
          return boardCard ? (
            <MuseV2PreviewPanel
              key={`muse-v2-${card.id}`}
              card={boardCard}
              result={card.museV2}
            />
          ) : null;
        })}
      <p className="text-muted-foreground text-xs break-all">
        清单指纹 {preflight.manifestHash}
      </p>
    </>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-secondary/50 rounded px-2 py-2">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-lg font-semibold">{value}</dd>
    </div>
  );
}
