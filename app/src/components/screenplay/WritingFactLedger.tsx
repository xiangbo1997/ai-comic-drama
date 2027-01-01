"use client";

import { useState } from "react";
import type { WritingSnapshot, WritingStoryFact } from "@/lib/screenplay/types";
import {
  storyCharacterNames,
  storyFactText,
} from "@/lib/screenplay/story-facts";
import { WRITING_BUTTON, WRITING_INPUT } from "./writing-api";

const kinds: Record<WritingStoryFact["kind"], string> = {
  setting: "设定",
  character: "人物",
  timeline: "时间",
  finance: "资金",
  prop: "道具",
  event: "事件",
};
const sources: Record<WritingStoryFact["source"]["kind"], string> = {
  user_setting: "你写的",
  confirmed_stage: "已核对的稿子",
  ai_inference: "导演推断",
  pending_confirmation: "还没核对",
};

export function WritingFactLedger({
  snapshot,
  unitKey,
}: {
  snapshot: WritingSnapshot;
  unitKey?: string;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<WritingStoryFact["kind"] | "">("");
  const [limit, setLimit] = useState(12);
  const facts = (snapshot.factLedger ?? []).filter(
    (fact) =>
      (!kind || fact.kind === kind) &&
      (!unitKey || fact.unitKey === "global" || fact.unitKey === unitKey)
  );
  const names = storyCharacterNames(snapshot);
  const units = new Map(snapshot.units.map((unit) => [unit.key, unit.title]));
  const links = (snapshot.causalLinks ?? []).filter(
    (link) =>
      !unitKey ||
      link.causeUnitKey === unitKey ||
      link.effectUnitKey === unitKey
  );
  const [visibleLinks, setVisibleLinks] = useState(8);
  const events = new Map<string, string>();
  if (open && links.length) {
    for (const fact of snapshot.factLedger ?? []) {
      if (
        fact.kind !== "event" ||
        fact.source.artifactKind !== "plan" ||
        typeof fact.value === "string"
      )
        continue;
      if (
        typeof fact.value.id === "string" &&
        typeof fact.value.action === "string"
      )
        events.set(fact.value.id, fact.value.action);
    }
  }
  const impacts = [
    ...new Set(
      snapshot.dependencyImpact?.flatMap(
        ({ affectedUnitKeys }) => affectedUnitKeys
      ) ?? []
    ),
  ];
  return (
    <section
      className="border-border space-y-3 rounded-xl border p-4 text-sm"
      aria-label="人物和设定"
    >
      <button
        type="button"
        className={WRITING_BUTTON}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "收起人物和设定" : "查看人物和设定"}
      </button>
      {open && (
        <>
          <p>当前规划记录 {links.length} 条因果关系。</p>
          {links.length > 0 && (
            <details>
              <summary className="cursor-pointer">查看因果关系</summary>
              <ol className="mt-2 space-y-2 text-xs">
                {links.slice(0, visibleLinks).map((link) => (
                  <li key={`${link.causeEventId}:${link.effectEventId}`}>
                    {units.get(link.causeUnitKey)} ·{" "}
                    {events.get(link.causeEventId) ?? "前面的事"}
                    {" → "}
                    {units.get(link.effectUnitKey)} ·{" "}
                    {events.get(link.effectEventId) ?? "后面的事"}
                  </li>
                ))}
              </ol>
              {links.length > visibleLinks && (
                <button
                  type="button"
                  className={WRITING_BUTTON}
                  onClick={() => setVisibleLinks(visibleLinks + 8)}
                >
                  查看更多因果关系
                </button>
              )}
            </details>
          )}
          {!!impacts.length && (
            <p>
              当前版本改动关联{" "}
              {impacts.map((key) => units.get(key) ?? key).join("、")}。
            </p>
          )}
          <label className="flex flex-wrap items-center gap-2">
            类别
            <select
              className={WRITING_INPUT}
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as typeof kind);
                setLimit(12);
              }}
            >
              <option value="">全部</option>
              {Object.entries(kinds).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {facts.length === 0 && (
            <p className="text-muted-foreground">当前范围没有这类内容。</p>
          )}
          <ul className="space-y-3">
            {facts.slice(0, limit).map((fact) => {
              const status =
                fact.status === "confirmed"
                  ? "已确认"
                  : fact.status === "stale"
                    ? "来源已过时"
                    : "待确认";
              return (
                <li key={fact.id} className="border-border border-b pb-2">
                  <p>
                    {kinds[fact.kind]} · {status} ·{" "}
                    {units.get(fact.unitKey) ?? "全剧"}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {sources[fact.source.kind]}
                  </p>
                  <p className="mt-1 leading-7 break-words whitespace-pre-wrap">
                    {storyFactText(fact, names)}
                  </p>
                  {fact.evidence && (
                    <blockquote className="text-muted-foreground mt-1 text-xs">
                      {fact.evidence}
                    </blockquote>
                  )}
                </li>
              );
            })}
          </ul>
          {facts.length > limit && (
            <button
              type="button"
              className={WRITING_BUTTON}
              onClick={() => setLimit(limit + 12)}
            >
              查看更多
            </button>
          )}
        </>
      )}
    </section>
  );
}
