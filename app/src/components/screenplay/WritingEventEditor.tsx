"use client";

import { previewEventMove } from "@/lib/screenplay/plan-checks";
import { useEffect, useRef, useState } from "react";
import {
  beatLabels,
  currentDramaticBeat,
} from "@/lib/screenplay/dramatic-beat";
import {
  DramaticBeatZ,
  type DramaticBeat,
  WritingEventZ,
  WritingPlanZ,
} from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import {
  writingRequest,
  writingUrl,
  WRITING_BUTTON,
  WRITING_INPUT,
} from "./writing-api";

interface EventDraft {
  id: string;
  unitKey: string;
  actorId: string;
  action: string;
  object: string;
  outcome: string;
  characterIds: string[];
  props: string[];
  evidence: string;
}

export function WritingEventEditor({
  snapshot,
  plan,
  event,
  characters,
  blocked,
  onDirtyChange,
  onSaved,
  onError,
}: {
  snapshot: WritingSnapshot;
  plan: WritingArtifactSnapshot;
  event: EventDraft;
  characters: Array<{ id: string; name: string }>;
  blocked: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (snapshot: WritingSnapshot) => void;
  onError: (message: string) => void;
}) {
  const scene = currentDramaticBeat(plan, event.unitKey);
  const originalBeat = scene?.eventId === event.id ? scene : undefined;
  const [beat, setBeat] = useState(originalBeat);
  const serializedBeat = JSON.stringify(originalBeat ?? null);
  const [draft, setDraft] = useState(event);
  const [propsText, setPropsText] = useState(event.props.join("、"));
  const [dirty, setDirty] = useState(false);
  const [baseVersion, setBaseVersion] = useState(snapshot.version);
  const [saving, setSaving] = useState(false);
  const [destination, setDestination] = useState<{
    key: string;
    version: number;
  } | null>(null);
  const [moving, setMoving] = useState(false);
  const movingRef = useRef(false);
  const [localError, setLocalError] = useState("");
  const dirtyRef = useRef(false);
  const base = useRef({ version: snapshot.version, content: plan.content });
  const serializedEvent = JSON.stringify(event);
  useEffect(() => {
    if (dirtyRef.current) return;
    const current = JSON.parse(serializedEvent) as EventDraft;
    setDraft(current);
    setBeat((JSON.parse(serializedBeat) as DramaticBeat | null) ?? undefined);
    setPropsText(current.props.join("、"));
    base.current = { version: snapshot.version, content: plan.content };
  }, [
    serializedBeat,
    serializedEvent,
    snapshot.version,
    plan.revisionId,
    plan.content,
  ]);
  const markDirty = () => {
    if (!dirtyRef.current) {
      base.current = { version: snapshot.version, content: plan.content };
      setBaseVersion(snapshot.version);
    }
    dirtyRef.current = true;
    setDirty(true);
    setLocalError("");
    onDirtyChange(true);
  };
  const change = (patch: Partial<EventDraft>) => {
    markDirty();
    setDraft((previous) => ({ ...previous, ...patch }));
  };
  const reset = () => {
    setDraft(event);
    setBeat(originalBeat);
    setPropsText(event.props.join("、"));
    setDirty(false);
    dirtyRef.current = false;
    setLocalError("");
    onDirtyChange(false);
  };
  const save = async () => {
    if (blocked || saving || !dirty || plan.projectionStatus !== "current")
      return;
    const validIds = new Set(characters.map((character) => character.id));
    const parsed = WritingEventZ.safeParse({
      ...draft,
      props: [
        ...new Set(
          propsText
            .split(/[\n，,、]/)
            .map((value) => value.trim())
            .filter(Boolean)
        ),
      ],
    });
    if (!parsed.success) {
      setLocalError("请补齐动作、结果并检查道具长度；本地修改已保留。");
      return;
    }
    if (
      !validIds.has(parsed.data.actorId) ||
      parsed.data.characterIds.some((id) => !validIds.has(id))
    ) {
      setLocalError("动作主体或参与人物不在当前人物池，请先核对骨架人物。");
      return;
    }
    const source = base.current.content;
    const currentEvents = Array.isArray(source.events)
      ? (source.events as EventDraft[])
      : [];
    if (currentEvents.filter((value) => value.id === event.id).length !== 1) {
      setLocalError("事件ID缺失或重复，请先核对当前规划；修改已保留。");
      return;
    }
    const updated = DramaticBeatZ.safeParse(beat);
    if (beat && !updated.success) {
      setLocalError("请补齐关键场面。没有相关物件时可以留空，修改仍然保留。");
      return;
    }
    const content = {
      ...source,
      ...(updated.success && Array.isArray(source.units)
        ? {
            units: source.units.map((unit) =>
              unit.key === event.unitKey
                ? { ...unit, dramaticBeat: updated.data }
                : unit
            ),
          }
        : {}),
      events: currentEvents.map((value) =>
        value.id === event.id ? parsed.data : value
      ),
    };
    if (!WritingPlanZ.safeParse(content).success) {
      setLocalError("当前规划结构不完整，请先解析并核对全剧规划；修改已保留。");
      return;
    }
    setSaving(true);
    try {
      // 结构编辑同时保存完整JSON原文，不能只改投影而保留互相矛盾的旧原文。
      const next = await writingRequest<WritingSnapshot>(
        `${writingUrl(snapshot.id)}/artifacts`,
        {
          artifactId: plan.id,
          expectedVersion: base.current.version,
          content,
          text: JSON.stringify(content, null, 2),
          locked: true,
          ...(snapshot.settings.specification.medium === "short_drama"
            ? { planningEventId: event.id }
            : {}),
        },
        "PATCH"
      );
      setDirty(false);
      dirtyRef.current = false;
      onDirtyChange(false);
      onError("");
      onSaved(next);
    } catch (error) {
      setLocalError(
        error instanceof Error
          ? error.message
          : "保存未完成，修改仍保留在此处。"
      );
    } finally {
      setSaving(false);
    }
  };
  const editable =
    !blocked && !saving && !moving && plan.projectionStatus === "current";
  const preview =
    destination && destination.version === snapshot.version && !dirty
      ? previewEventMove(plan.content, event.id, destination.key)
      : undefined;
  const exchange = preview?.plan?.events.find((e) => e.id === preview.exchange);
  const move = async () => {
    if (
      !editable ||
      !preview?.plan ||
      !destination ||
      movingRef.current ||
      plan.stale
    )
      return;
    movingRef.current = true;
    setMoving(true);
    setLocalError("");
    try {
      const next = await writingRequest<WritingSnapshot>(
        writingUrl(snapshot.id) + "/artifacts",
        {
          artifactId: plan.id,
          expectedVersion: destination.version,
          planningMove: {
            eventId: event.id,
            toUnitKey: destination.key,
            exchangeId: preview.exchange,
          },
        },
        "PATCH"
      );
      setDestination(null);
      onError("");
      onSaved(next);
    } catch (error) {
      setLocalError(
        error instanceof Error
          ? error.message
          : "移动失败，请核对本版规划后重试。"
      );
    } finally {
      movingRef.current = false;
      setMoving(false);
    }
  };
  return (
    <aside
      aria-label="事件编辑侧栏"
      className="border-border min-w-0 space-y-4 rounded-xl border p-4"
    >
      <div>
        <h4 className="font-medium">编辑事件 · {event.id}</h4>
        <p className="text-muted-foreground mt-1 text-xs">
          归属 {event.unitKey} · ID与归属单元保持不变
        </p>
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed">
        保存后会保留历史版本并锁定全局规划。短剧事件修改会检查关联并启动当前版本的规划审核。
      </p>
      {plan.projectionStatus !== "current" && (
        <p role="status" className="text-xs text-amber-200">
          规划原文已变更，请先重新解析当前原文，再继续编辑事件。
        </p>
      )}
      {dirty && baseVersion !== snapshot.version && (
        <p role="status" className="text-xs text-amber-200">
          工作区已有更新，本地修改已保留；保存时将核对原版本。
        </p>
      )}
      <label className="block text-sm">
        动作主体
        <select
          aria-label="动作主体"
          className={`${WRITING_INPUT} mt-1`}
          value={draft.actorId}
          disabled={!editable}
          onChange={(event) => {
            const actorId = event.target.value;
            change({
              actorId,
              characterIds: [...new Set([...draft.characterIds, actorId])],
            });
          }}
        >
          {!characters.some((character) => character.id === draft.actorId) && (
            <option value={draft.actorId}>未知人物 {draft.actorId}</option>
          )}
          {characters.map((character) => (
            <option value={character.id} key={character.id}>
              {character.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        事件动作
        <textarea
          aria-label="事件动作"
          rows={3}
          maxLength={1000}
          className={`${WRITING_INPUT} mt-1`}
          value={draft.action}
          disabled={!editable}
          onChange={(event) => change({ action: event.target.value })}
        />
      </label>
      <label className="block text-sm">
        事件对象
        <input
          aria-label="事件对象"
          maxLength={500}
          className={`${WRITING_INPUT} mt-1`}
          value={draft.object}
          disabled={!editable}
          onChange={(event) => change({ object: event.target.value })}
        />
      </label>
      <label className="block text-sm">
        事件结果
        <textarea
          aria-label="事件结果"
          rows={3}
          maxLength={1000}
          className={`${WRITING_INPUT} mt-1`}
          value={draft.outcome}
          disabled={!editable}
          onChange={(event) => change({ outcome: event.target.value })}
        />
      </label>
      <label className="block text-sm">
        事件道具
        <textarea
          aria-label="事件道具"
          rows={2}
          className={`${WRITING_INPUT} mt-1`}
          value={propsText}
          disabled={!editable}
          onChange={(event) => {
            markDirty();
            setPropsText(event.target.value);
          }}
        />
        <span className="text-muted-foreground mt-1 block text-xs">
          用顿号、逗号或换行分隔，最多40项。
        </span>
      </label>
      <details className="text-sm">
        <summary>参与人物（{draft.characterIds.length}）</summary>
        <div className="mt-2 flex flex-wrap gap-3">
          {characters.map((character) => (
            <label
              key={character.id}
              className="flex items-center gap-2 text-xs"
            >
              <input
                type="checkbox"
                checked={draft.characterIds.includes(character.id)}
                disabled={!editable || character.id === draft.actorId}
                onChange={(event) =>
                  change({
                    characterIds: event.target.checked
                      ? [...draft.characterIds, character.id]
                      : draft.characterIds.filter((id) => id !== character.id),
                  })
                }
              />
              {character.name}
            </label>
          ))}
        </div>
      </details>
      {beat && (
        <details className="space-y-2 text-sm">
          <summary className="min-h-9 cursor-pointer">
            修改这集的关键场面
          </summary>
          {(Object.keys(beatLabels) as (keyof typeof beatLabels)[]).map(
            (key) => {
              const label =
                key === "hook" && snapshot.units.at(-1)?.key === event.unitKey
                  ? "结尾回应"
                  : beatLabels[key];
              return (
                <label key={key} className="block">
                  {label}
                  <textarea
                    aria-label={label}
                    rows={2}
                    maxLength={400}
                    className={WRITING_INPUT + " mt-1"}
                    disabled={!editable}
                    value={beat[key]}
                    onChange={(e) => {
                      markDirty();
                      setBeat({ ...beat, [key]: e.target.value });
                    }}
                  />
                </label>
              );
            }
          )}
        </details>
      )}
      {snapshot.settings.specification.medium === "short_drama" &&
        snapshot.units.length > 1 && (
          <details className="space-y-2 text-sm">
            <summary className="min-h-9 cursor-pointer">
              移动事件到其他集
            </summary>
            <label className="block">
              目标集
              <select
                aria-label="目标集"
                className={WRITING_INPUT + " mt-1"}
                value={destination?.key ?? ""}
                disabled={!editable || dirty || plan.stale}
                onChange={(e) => {
                  setLocalError("");
                  setDestination(
                    e.target.value
                      ? { key: e.target.value, version: snapshot.version }
                      : null
                  );
                }}
              >
                <option value="">选一集查看影响</option>
                {snapshot.units
                  .filter((u) => u.key !== event.unitKey)
                  .map((u) => (
                    <option key={u.key} value={u.key}>
                      第{u.order}集 · {u.title}
                    </option>
                  ))}
              </select>
            </label>
            {plan.stale ? (
              <p>请先按最新故事更新规划。</p>
            ) : dirty ? (
              <p>先保存或放弃本次修改，再预览移动。</p>
            ) : destination && !preview ? (
              <p>规划已更新，请重新选择目标集查看影响。</p>
            ) : null}
            {preview && (
              <div className="space-y-2 break-words">
                {preview.episodes.length > 0 && (
                  <p>需要核对第 {preview.episodes.join("、")} 集。</p>
                )}
                {preview.error ? (
                  <p role="alert">{preview.error}</p>
                ) : (
                  <>
                    <p>
                      {exchange
                        ? "为保留两集的关键事件，将与“" +
                          exchange.action +
                          "”互换。两集都只有这一件事时，摘要也会互换。"
                        : "只移动这件事，原集其余事件保留。"}
                    </p>
                    <p>
                      请核对时间、人物知情和物件去向。原稿保留在历史，已写的正文不变。保存后将审核新规划。
                    </p>
                    {preview.checks.map((note, index) => (
                      <p key={index}>{note}</p>
                    ))}
                    <button
                      className={WRITING_BUTTON}
                      disabled={!editable || plan.stale}
                      onClick={() => void move()}
                    >
                      {moving
                        ? "正在移动事件…"
                        : exchange
                          ? "确认互换事件并锁定规划"
                          : "确认移动事件并锁定规划"}
                    </button>
                  </>
                )}
              </div>
            )}
          </details>
        )}
      {localError && (
        <p role="alert" className="text-sm text-amber-200">
          {localError}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className={WRITING_BUTTON}
          disabled={!dirty || !editable}
          onClick={() => void save()}
        >
          {saving ? "保存中…" : "保存事件并锁定规划"}
        </button>
        <button
          className={WRITING_BUTTON}
          disabled={!dirty || saving}
          onClick={reset}
        >
          放弃事件修改
        </button>
      </div>
      {dirty && (
        <p role="status" className="text-xs text-amber-200">
          事件有未保存修改，请先保存或明确放弃后再切换节点。
        </p>
      )}
    </aside>
  );
}
