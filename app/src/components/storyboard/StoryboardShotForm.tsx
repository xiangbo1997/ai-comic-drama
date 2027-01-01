"use client";

import { useState } from "react";
import type { TimedShot } from "@/lib/timed-storyboard";
import type { ShotEdit } from "@/lib/timed-storyboard-editing";
import {
  WRITING_BUTTON as button,
  WRITING_INPUT as input,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";

const directionFields = [
  ["shotSize", "景别", 200],
  ["camera", "运镜", 200],
  ["lighting", "灯光", 200],
  ["sound", "声音", 600],
  ["continuity", "连戏", 1200],
] as const;

const shootingChecks = [
  ["visual", "画面", "要说明这一镜看见什么"],
  ["shotSize", "景别", "要让机位距离明确"],
  ["camera", "运镜", "要说明镜头是否固定或移动"],
  ["continuity", "连戏", "要说明与前后镜头怎样接上"],
] as const;

export function StoryboardShotForm({
  shot,
  editableDialogue,
  original,
  onSave,
  onCancel,
}: {
  shot: TimedShot;
  editableDialogue: boolean;
  original: string[];
  onSave: (edit: ShotEdit) => void;
  onCancel: () => void;
}) {
  const [checklist, setChecklist] = useState(
    () =>
      Object.fromEntries(
        shootingChecks.map(([name]) => [name, Boolean(shot[name])])
      ) as Record<string, boolean>
  );
  const updateChecklist = (form: HTMLFormElement) => {
    const fields = new FormData(form);
    setChecklist(
      Object.fromEntries(
        shootingChecks.map(([name]) => [
          name,
          Boolean(String(fields.get(name) ?? "").trim()),
        ])
      )
    );
  };
  return (
    <form
      className="bg-background space-y-3 rounded-lg border p-3 text-xs"
      onInput={(event) => updateChecklist(event.currentTarget)}
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const read = (name: string) => String(fields.get(name) ?? "");
        onSave({
          durationMs: Math.round(Number(read("duration")) * 1000),
          measuredSpeechMs: read("measured")
            ? Math.round(Number(read("measured")) * 1000)
            : null,
          locked: fields.has("locked"),
          visual: read("visual"),
          ...Object.fromEntries(
            directionFields.map(([name]) => [name, read(name)])
          ),
          ...(editableDialogue
            ? { speaker: read("speaker"), dialogue: read("dialogue") }
            : {}),
        });
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <label>
          镜长（秒）
          <input
            className={input}
            name="duration"
            type="number"
            step="0.001"
            min="0.001"
            required
            defaultValue={(shot.endMs - shot.startMs) / 1000}
          />
        </label>
        {shot.dialogue && (
          <label>
            实读对白时长（秒）
            <input
              className={input}
              name="measured"
              type="number"
              step="0.001"
              min="0.001"
              max="600"
              defaultValue={
                shot.measuredSpeechMs ? shot.measuredSpeechMs / 1000 : ""
              }
            />
          </label>
        )}
      </div>
      <label className="block">
        画面
        <textarea
          className={input}
          name="visual"
          rows={3}
          required
          maxLength={3000}
          defaultValue={shot.visual}
        />
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        {directionFields.map(([name, label, limit]) => (
          <label key={name}>
            {label}
            <textarea
              className={input}
              rows={2}
              name={name}
              maxLength={limit}
              defaultValue={shot[name]}
            />
          </label>
        ))}
        {editableDialogue && (
          <>
            <label>
              角色
              <input
                className={input}
                name="speaker"
                maxLength={200}
                defaultValue={shot.speaker}
              />
            </label>
            <label>
              对白
              <textarea
                className={input}
                name="dialogue"
                rows={2}
                maxLength={4000}
                defaultValue={shot.dialogue}
              />
            </label>
          </>
        )}
      </div>
      <section
        className="bg-muted/40 space-y-2 rounded-md border p-2"
        aria-label="拍摄前检查"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <strong>拍摄前检查</strong>
          <span className="text-muted-foreground">
            {Object.values(checklist).filter(Boolean).length}/
            {shootingChecks.length} 项已填写
          </span>
        </div>
        <ul className="grid gap-1 sm:grid-cols-2">
          {shootingChecks.map(([name, label, hint]) => (
            <li
              key={name}
              className={
                checklist[name] ? "text-emerald-700" : "text-amber-700"
              }
            >
              <span aria-hidden="true">{checklist[name] ? "✓" : "○"}</span>{" "}
              <span>{label}</span>
              {!checklist[name] && (
                <span className="text-muted-foreground">
                  {" "}
                  · 待补充（{hint}）
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      {original.length > 0 && (
        <div className="bg-muted space-y-1 rounded-md p-2">
          <strong>对应原文</strong>
          {original.map((line, index) => (
            <p className="break-words" key={index}>
              {line}
            </p>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          <input name="locked" type="checkbox" defaultChecked={shot.locked} />
          锁定这一镜，重做分镜时不动它
        </label>
        <button className={primary} type="submit">
          保存修改
        </button>
        <button className={button} type="button" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  );
}
