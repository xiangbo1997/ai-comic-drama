"use client";
import { useMemo, useState } from "react";
import { checkEpisodes } from "@/lib/screenplay/plan-checks";
import { screenplayScenes } from "@/lib/screenplay/scenes";
import {
  currentDramaticBeat,
  formatDramaticBeat,
} from "@/lib/screenplay/dramatic-beat";
import { WritingEventZ } from "@/lib/screenplay/contracts";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { isSavedWritingArtifact } from "@/lib/screenplay/presentation";
import {
  unitLabel,
  writingUrl,
  WRITING_BUTTON,
  WRITING_INPUT,
} from "./writing-api";
import { WritingEventEditor } from "./WritingEventEditor";
const objects = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter(
        (v): v is Record<string, unknown> =>
          !!v && typeof v === "object" && !Array.isArray(v)
      )
    : [];
const label = (value: unknown) => (typeof value === "string" ? value : "");
const strings = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string")
    : [];
export function WritingStoryCanvas({
  snapshot,
  selected,
  onSelect,
  onSnapshot,
  onError,
  onDirtyChange,
  blocked = false,
}: {
  snapshot: WritingSnapshot;
  selected: string;
  onSelect: (key: string) => void;
  onSnapshot?: (snapshot: WritingSnapshot) => void;
  onError?: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  blocked?: boolean;
}) {
  const [view, setView] = useState("units");
  const [character, setCharacter] = useState("");
  const [eventCharacter, setEventCharacter] = useState("");
  const [eventUnit, setEventUnit] = useState("");
  const [eventId, setEventId] = useState("");
  const [eventDirty, setEventDirty] = useState(false);
  const [retainedEvent, setRetainedEvent] = useState<{
    id: string;
    event: typeof WritingEventZ._output;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const plan = snapshot.artifacts.find(
    (a) => a.kind === "plan" && a.unitKey === "global"
  );
  const skeleton = snapshot.artifacts.find(
    (a) => a.kind === "skeleton" && a.unitKey === "global"
  );
  const characters = objects(skeleton?.content.characters);
  const names = new Map(characters.map((c) => [label(c.id), label(c.name)]));
  const eventCharacters = characters.map((c) => ({
    id: label(c.id),
    name: label(c.name),
  }));
  if (snapshot.settings.specification.medium === "spoken_ad") {
    for (const [id, name] of [
      ["narrator", "口播者"],
      ["product", "产品"],
    ])
      if (!eventCharacters.some((character) => character.id === id))
        eventCharacters.push({ id, name });
  }
  const events = objects(plan?.content.events);
  const chosenEvent = events.find((event) => event.id === eventId);
  const parsedEvent = WritingEventZ.safeParse(chosenEvent);
  const editorEvent =
    eventDirty && retainedEvent?.id === eventId
      ? retainedEvent.event
      : parsedEvent.success
        ? parsedEvent.data
        : null;
  const changeView = (action: () => void) => {
    if (eventDirty) {
      setNotice("事件有未保存修改，请先保存或明确放弃后再切换。");
      return;
    }
    setNotice("");
    action();
  };
  const unitNames = new Map(
    snapshot.units.map((u) => [
      u.key,
      `${u.order}${unitLabel(snapshot.settings)} · ${u.title}`,
    ])
  );
  const displayKeys = (value: unknown) =>
    strings(value)
      .map((id) => unitNames.get(id) || id)
      .join("、");
  const impact = plan?.planningImpact;
  const continuity = objects(plan?.content.continuityRecords);
  const checks =
    plan &&
    !plan.stale &&
    plan.projectionStatus === "current" &&
    snapshot.settings.specification.medium === "short_drama"
      ? checkEpisodes(plan.content)
      : [];
  return (
    <section
      className="border-border space-y-4 rounded-xl border p-4"
      aria-label="故事画布"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-medium">全局故事画布</h3>
        {isSavedWritingArtifact(plan) && (
          <a
            className="text-primary underline"
            href={`${writingUrl(snapshot.id)}/export?kind=plan&format=txt`}
          >
            下载全剧规划
          </a>
        )}
      </div>
      {impact && (
        <details className="text-sm">
          <summary className="cursor-pointer">本版本的关联检查</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {[
              ["变更单元", displayKeys(impact.changedUnits)],
              ["待核对承接", displayKeys(impact.nextUnits)],
              [
                "人物",
                impact.characters.map((id) => names.get(id) || id).join("、"),
              ],
              ["故事线", impact.storylines.join("、")],
              ["人物关系", impact.relationships.join("、")],
              ["伏笔", impact.threads.join("、")],
              ["连续性记录", impact.continuity.join("、")],
            ]
              .filter(([, value]) => value)
              .map(([title, value]) => (
                <li key={title}>
                  {title} · {value}
                </li>
              ))}
          </ul>
          <p className="mt-2 text-xs">
            请核对关联剧情及承接，再审核当前规划版本。
          </p>
        </details>
      )}
      {checks.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">
            跨集核对（{checks.length}）
          </summary>
          <ol className="mt-2 space-y-2 break-words">
            {checks.map((finding, i) => (
              <li key={i}>
                <p>{finding.advice}</p>
                {finding.episodes.map((n, at) => (
                  <p key={at} className="text-muted-foreground text-xs">
                    第{n}集 · {finding.quotes[at]}
                  </p>
                ))}
              </li>
            ))}
          </ol>
        </details>
      )}
      {continuity.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">
            连续性记录（{continuity.length}）
          </summary>
          <ul className="mt-2 space-y-1 text-xs">
            {continuity.map((record) => (
              <li key={label(record.id)}>
                {displayKeys([record.unitKey])} · {label(record.change)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="flex flex-wrap gap-2" aria-label="画布视图">
        {[
          ["units", "按单元"],
          ["events", "人物事件"],
          ["storylines", "故事线"],
          ["relationships", "人物关系"],
          ["threads", "伏笔"],
        ].map(([key, text]) => (
          <button
            key={key}
            className={`${WRITING_BUTTON} min-h-11 text-xs ${view === key ? "border-primary text-primary" : ""}`}
            aria-pressed={view === key}
            onClick={() => changeView(() => setView(key))}
          >
            {text}
          </button>
        ))}
      </div>
      {notice && (
        <p role="status" className="text-sm text-amber-200">
          {notice}
        </p>
      )}
      {view === "events" && (
        <div className="space-y-4">
          <p className="text-muted-foreground text-xs">
            人物、故事线与关系线共用下列事件ID。首版编辑已有事件，保存后锁定整份全局规划。
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs">
              人物筛选
              <select
                aria-label="事件人物筛选"
                className={`${WRITING_INPUT} mt-1`}
                value={eventCharacter}
                onChange={(event) =>
                  changeView(() => setEventCharacter(event.target.value))
                }
              >
                <option value="">全部人物</option>
                {eventCharacters.map((character) => (
                  <option key={character.id} value={character.id}>
                    {character.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              单元筛选
              <select
                aria-label="事件单元筛选"
                className={`${WRITING_INPUT} mt-1`}
                value={eventUnit}
                onChange={(event) =>
                  changeView(() => setEventUnit(event.target.value))
                }
              >
                <option value="">全部单元</option>
                {snapshot.units.map((unit) => (
                  <option key={unit.key} value={unit.key}>
                    {unitNames.get(unit.key)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-2">
              {events
                .filter(
                  (event) =>
                    (!eventUnit || event.unitKey === eventUnit) &&
                    (!eventCharacter ||
                      event.actorId === eventCharacter ||
                      strings(event.characterIds).includes(eventCharacter))
                )
                .map((event) => (
                  <button
                    key={label(event.id)}
                    aria-label={`编辑事件 ${label(event.id)}`}
                    className={`${WRITING_BUTTON} w-full min-w-0 text-left ${event.id === eventId ? "border-primary" : ""}`}
                    aria-pressed={event.id === eventId}
                    onClick={() =>
                      changeView(() => setEventId(label(event.id)))
                    }
                  >
                    <p className="text-muted-foreground text-xs">
                      {unitNames.get(label(event.unitKey)) ||
                        label(event.unitKey)}{" "}
                      · {label(event.id)}
                    </p>
                    <p className="mt-1 text-sm break-words">
                      {names.get(label(event.actorId)) || label(event.actorId)}{" "}
                      · {label(event.action)}
                    </p>
                    <p className="text-muted-foreground mt-1 text-xs break-words">
                      结果：{label(event.outcome)}
                    </p>
                  </button>
                ))}
              {!events.length && (
                <p className="text-muted-foreground text-sm">
                  当前规划尚无事件，请先完成规划并核对结构。
                </p>
              )}
            </div>
            {plan && editorEvent && onSnapshot ? (
              <WritingEventEditor
                key={eventId}
                snapshot={snapshot}
                plan={plan}
                event={editorEvent}
                characters={eventCharacters}
                blocked={blocked}
                onDirtyChange={(dirty) => {
                  if (dirty && !eventDirty && parsedEvent.success)
                    setRetainedEvent({ id: eventId, event: parsedEvent.data });
                  else if (!dirty) setRetainedEvent(null);
                  setEventDirty(dirty);
                  onDirtyChange?.(dirty);
                }}
                onError={(message) => onError?.(message)}
                onSaved={(next) => {
                  setNotice(
                    next.activeJob?.artifactKind === "plan" &&
                      next.activeJob.action === "review"
                      ? "事件已保存，全局规划已锁定，正在审核关联剧情。"
                      : next.artifacts.find(
                            (artifact) => artifact.id === plan.id
                          )?.projectionStatus === "current"
                        ? "事件已保存，全局规划已锁定，关联剧情待审核。"
                        : "事件已保存，全局规划已锁定；请重新解析并复审，相关下游稿件需核对。"
                  );
                  onSnapshot(next);
                }}
              />
            ) : (
              <p className="text-muted-foreground text-sm">
                {chosenEvent
                  ? "当前事件结构不完整，请先解析核对规划。"
                  : "选择一个事件查看和编辑。"}
              </p>
            )}
          </div>
        </div>
      )}
      {view === "units" && (
        <>
          {snapshot.units.length > 1 && (
            <details className="border-border rounded-lg border p-3" open>
              <summary className="cursor-pointer text-sm font-medium">
                全剧起因、经过、结果总览
              </summary>
              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                {snapshot.units.map((unit) => {
                  const unitEvents = events.filter(
                    (event) => event.unitKey === unit.key
                  );
                  const first = unitEvents[0];
                  const last = unitEvents.at(-1);
                  const cause = first
                    ? `${names.get(label(first.actorId)) || label(first.actorId)}${label(first.action)}${label(first.object) ? ` · ${label(first.object)}` : ""}`
                    : unit.summary;
                  const process =
                    unitEvents.length > 1
                      ? unitEvents
                          .slice(0, -1)
                          .map((event) => label(event.action))
                          .filter(Boolean)
                          .join("、")
                      : "暂无可拆分的中段事件";
                  const result = label(last?.outcome) || unit.summary;
                  return (
                    <article
                      className="border-border min-w-0 rounded-md border p-3 text-xs"
                      key={unit.key}
                    >
                      <h4 className="text-sm font-medium">
                        第 {unit.order} {unitLabel(snapshot.settings)} ·{" "}
                        {unit.title}
                      </h4>
                      <dl className="mt-2 space-y-2">
                        <div>
                          <dt className="text-muted-foreground">起因</dt>
                          <dd className="mt-0.5 break-words">{cause}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">经过</dt>
                          <dd className="mt-0.5 break-words">{process}</dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">结果</dt>
                          <dd className="mt-0.5 break-words">{result}</dd>
                        </div>
                      </dl>
                    </article>
                  );
                })}
              </div>
              <p className="text-muted-foreground mt-3 text-xs">
                总览只引用已保存的单元摘要和事件。缺少事件时保留原摘要，不替作者补写剧情。
              </p>
            </details>
          )}
          {objects(plan?.content.parts).map((part) => (
            <p key={label(part.id)} className="text-muted-foreground text-xs">
              {label(part.title)} · {String(part.start)}–{String(part.end)} ·{" "}
              {label(part.goal)}
            </p>
          ))}
          <label className="flex items-center gap-2 text-xs">
            人物筛选
            <select
              aria-label="画布人物筛选"
              className={`${WRITING_INPUT} max-w-52`}
              value={character}
              onChange={(e) => setCharacter(e.target.value)}
            >
              <option value="">全部人物</option>
              {characters.map((c) => (
                <option key={label(c.id)} value={label(c.id)}>
                  {label(c.name)}
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {snapshot.units
              .filter(
                (u) =>
                  !character ||
                  events.some(
                    (e) =>
                      e.unitKey === u.key &&
                      (e.actorId === character ||
                        strings(e.characterIds).includes(character))
                  )
              )
              .map((u) => {
                const spec = snapshot.settings.specification;
                const multi =
                  spec.medium === "short_drama" && spec.episodeCount > 1;
                const beat = multi
                  ? currentDramaticBeat(plan, u.key)
                  : undefined;
                const unitEvents =
                  multi && !plan?.stale && plan?.projectionStatus === "current"
                    ? events.filter((event) => event.unitKey === u.key)
                    : [];
                const featured = unitEvents.find(
                  (event) => event.id === beat?.eventId
                );
                const cast = [
                  ...new Set(
                    unitEvents
                      .flatMap((event) => [
                        label(event.actorId),
                        ...strings(event.characterIds),
                      ])
                      .map((id) => names.get(id))
                      .filter(Boolean)
                  ),
                ];
                const script = snapshot.artifacts.find(
                  (a) => a.kind === "script" && a.unitKey === u.key
                );
                const outline = snapshot.artifacts.find(
                  (a) => a.kind === "outline" && a.unitKey === u.key
                );
                return (
                  <button
                    key={u.id}
                    className={`min-w-0 rounded-lg border p-3 text-left ${selected === u.key ? "border-primary bg-primary/5" : "border-border hover:bg-secondary/50"}`}
                    onClick={() => changeView(() => onSelect(u.key))}
                  >
                    <p className="text-sm font-medium">
                      第 {u.order} {unitLabel(snapshot.settings)} · {u.title}
                    </p>
                    <p className="text-muted-foreground mt-2 line-clamp-3 text-xs leading-relaxed">
                      {u.summary}
                    </p>
                    {cast.length > 0 && (
                      <p className="mt-2 text-xs break-words">
                        出场人物 · {cast.join("、")}
                      </p>
                    )}
                    {beat && featured && (
                      <span className="mt-2 block text-xs leading-relaxed [overflow-wrap:anywhere] break-words whitespace-pre-line">
                        {formatDramaticBeat(
                          beat,
                          spec.medium === "short_drama" &&
                            u.order === spec.episodeCount,
                          [label(featured.action), label(featured.outcome)]
                        )}
                      </span>
                    )}
                    <p className="mt-3 text-xs">
                      {isSavedWritingArtifact(outline)
                        ? "大纲已保存"
                        : "大纲待写"}{" "}
                      ·{" "}
                      {isSavedWritingArtifact(script)
                        ? "正文已保存"
                        : script?.candidate
                          ? "仅候选，正文待写"
                          : "正文待写"}
                      {multi &&
                        script &&
                        isSavedWritingArtifact(script) &&
                        (script.stale || script.projectionStatus !== "current"
                          ? " · 待核对"
                          : " · " +
                            screenplayScenes(script.text).length +
                            " 场")}
                      {script?.locked ? " · 人工锁定" : ""}
                    </p>
                  </button>
                );
              })}
          </div>
          {!snapshot.units.length && (
            <p className="text-muted-foreground text-sm">
              完成全剧规划后，人物与单元卡片会显示在这里。
            </p>
          )}
        </>
      )}
      {view === "storylines" && (
        <div className="space-y-3">
          {objects(plan?.content.storylines).map((line) => (
            <article
              key={label(line.id)}
              className="border-border rounded-lg border p-3"
            >
              <h4 className="text-sm font-medium">
                {line.kind === "main" ? "主线" : "副线"} · {label(line.title)}
              </h4>
              <p className="mt-2 text-sm leading-relaxed">
                {label(line.start)}
              </p>
              <ul className="text-muted-foreground mt-2 list-inside list-disc space-y-1 text-xs">
                {strings(line.turns).map((turn, i) => (
                  <li key={i}>{turn}</li>
                ))}
              </ul>
              <p className="mt-2 text-sm">收束：{label(line.ending)}</p>
              <p className="text-muted-foreground mt-2 text-xs">
                涉及：{displayKeys(line.unitKeys)}
              </p>
            </article>
          ))}
        </div>
      )}
      {view === "relationships" && (
        <div className="space-y-3">
          {objects(plan?.content.relationships).map((line) => (
            <article
              key={label(line.id)}
              className="border-border rounded-lg border p-3"
            >
              <h4 className="text-sm font-medium">
                {strings(line.characterIds)
                  .map((id) => names.get(id) || id)
                  .join(" ↔ ")}
              </h4>
              <p className="mt-2 text-sm">起点：{label(line.start)}</p>
              <ul className="text-muted-foreground mt-2 space-y-2 text-xs">
                {objects(line.changes).map((change, i) => (
                  <li key={i}>
                    {unitNames.get(label(change.unitKey)) ||
                      label(change.unitKey)}{" "}
                    · {label(change.change)}{" "}
                    <span className="opacity-60">
                      事件 {label(change.eventId)}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-sm">终点：{label(line.ending)}</p>
            </article>
          ))}
        </div>
      )}
      {view === "threads" && (
        <div className="space-y-3">
          {objects(plan?.content.threads).map((thread) => (
            <article
              key={label(thread.id)}
              className="border-border rounded-lg border p-3"
            >
              <p className="text-sm font-medium">{label(thread.promise)}</p>
              <p className="text-muted-foreground mt-2 text-xs">
                埋设：
                {unitNames.get(label(thread.plantedUnitKey)) ||
                  label(thread.plantedUnitKey)}{" "}
                · 计划回收：
                {unitNames.get(label(thread.payoffUnitKey)) ||
                  label(thread.payoffUnitKey) ||
                  "未定"}
              </p>
              <p className="mt-2 text-xs">
                {thread.status === "resolved"
                  ? "已记录回收依据"
                  : thread.status === "open_intentionally"
                    ? "明确保留开放"
                    : "计划中"}{" "}
                · {label(thread.reason)}
              </p>
            </article>
          ))}
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        画布使用已保存的结构数据；筛选只改变视图。修改正文后，相关结构需重新解析确认。
      </p>
    </section>
  );
}
