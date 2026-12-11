import {
  currentReview,
  WritingEventZ,
  writingReferenceSearchTerms,
} from "./contracts";
import type { WritingSnapshot } from "./types";

export function writingUnitKeyOrder(key: string) {
  return Number(key.match(/\d+$/)?.[0] ?? 0);
}

function records(input: unknown): Record<string, unknown>[] {
  return Array.isArray(input)
    ? input.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === "object" && !Array.isArray(item)
      )
    : [];
}

export function screenplayBody(text: string) {
  return text.split(/^\s*【(?:AI真人视频生成)?分镜提示词】\s*$/m, 1)[0] ?? "";
}

export function selectWritingContinuity(
  { settings, artifacts }: Pick<WritingSnapshot, "settings" | "artifacts">,
  unitKey: string
) {
  const order = writingUnitKeyOrder(unitKey);
  if (order < 2 || settings.specification.medium !== "short_drama") return [];

  const plan = artifacts.find(
    (item) => item.kind === "plan" && item.unitKey === "global"
  );
  const units = records(plan?.content.units);
  const unit = units.find((item) => item.key === unitKey);
  if (!unit) return [];
  const activeKeys = new Set(units.map((item) => item.key));
  const events = records(plan?.content.events)
    .filter((item) => item.unitKey === unitKey)
    .flatMap((item) => WritingEventZ.safeParse(item).data ?? []);
  const referencedProps = new Set(
    events.flatMap((event) => [event.object, ...event.props]).filter(Boolean)
  );
  const plannedThreads = records(plan?.content.threads).filter(
    (thread) => thread.payoffUnitKey === unitKey
  );
  const terms = writingReferenceSearchTerms(
    [
      unit.title,
      unit.summary,
      ...events.flatMap((event) => [
        event.object,
        ...event.props,
        event.action,
        event.outcome,
      ]),
      ...plannedThreads.map((thread) => thread.promise),
    ].join("，")
  );
  const sources = artifacts
    .filter(
      (item) =>
        item.kind === "script" &&
        item.revisionId &&
        activeKeys.has(item.unitKey) &&
        writingUnitKeyOrder(item.unitKey) < order
    )
    .sort(
      (left, right) =>
        writingUnitKeyOrder(right.unitKey) - writingUnitKeyOrder(left.unitKey)
    );

  // 相邻两集正文沿用原有上下文，补充更早的最新已审稿及其逐字证据。
  return sources
    .slice(2)
    .filter(currentReview)
    .flatMap((source) => {
      const body = screenplayBody(source.text);
      const relatedThread = plannedThreads.some(
        (thread) => thread.plantedUnitKey === source.unitKey
      );
      return records(source.content.events).flatMap((item) => {
        const event = WritingEventZ.safeParse(item).data;
        if (
          !event ||
          event.unitKey !== source.unitKey ||
          !event.evidence.trim() ||
          event.evidence.length > 500 ||
          !body.includes(event.evidence)
        )
          return [];
        const anchors = [event.object, ...event.props].filter(Boolean);
        const quote = [
          ...anchors,
          event.action,
          event.outcome,
          event.evidence,
        ].join("，");
        const score =
          terms.reduce(
            (total, term) => total + (quote.includes(term) ? term.length : 0),
            0
          ) +
          anchors.filter((anchor) => referencedProps.has(anchor)).length * 12 +
          (relatedThread ? 3 : 0);
        if (score < 2) return [];
        return [
          {
            score,
            unitKey: source.unitKey,
            revisionId: source.revisionId,
            contentHash: source.contentHash,
            eventId: event.id,
            evidence: event.evidence,
          },
        ];
      });
    })
    .sort(
      (left, right) =>
        right.score - left.score ||
        writingUnitKeyOrder(right.unitKey) -
          writingUnitKeyOrder(left.unitKey) ||
        left.eventId.localeCompare(right.eventId)
    )
    .slice(0, 8)
    .map(({ score: _score, ...evidence }) => evidence);
}
