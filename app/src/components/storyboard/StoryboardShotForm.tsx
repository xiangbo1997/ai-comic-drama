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
  ["visual", "画面", "还没写，要说明这一镜看见什么"],
  ["shotSize", "景别", "还没写，要让人知道拍多近"],
  ["camera", "运镜", "还没写，要说明镜头动不动"],
  ["continuity", "连戏", "还没写，要说明和前后镜头怎么接"],
] as const;

export function StoryboardShotForm({
  shot,
  editableDialogue,
  original,
  scriptHref,
  onSave,
  onCancel,
}: {
  shot: TimedShot;
  editableDialogue: boolean;
  original: string[];
  /** 跟着剧本走的分镜，台词回剧本改。 */
  scriptHref?: string;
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
  const missing = shootingChecks.filter(([name]) => !checklist[name]);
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
            directionFields.map(([name]) => [
              name,
              name === "camera" && read(name) === "固定机位"
                ? "static"
                : read(name),
            ])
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
      {!editableDialogue && shot.dialogue && (
        <p className="text-muted-foreground">
          台词和剧本保持一致，
          {scriptHref ? (
            <a className="text-primary underline" href={scriptHref}>
              去剧本里改台词
            </a>
          ) : (
            "要改请到“更多”里的“原文”"
          )}
          。
        </p>
      )}
      {editableDialogue && (
        <div className="grid gap-2 sm:grid-cols-2">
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
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {directionFields.map(([name, label, limit]) => (
          <label key={name}>
            {label}
            <textarea
              className={input}
              rows={2}
              name={name}
              maxLength={limit}
              defaultValue={
                name === "camera" && shot[name] === "static"
                  ? "固定机位"
                  : shot[name]
              }
            />
          </label>
        ))}
      </div>
      {missing.length > 0 && (
        <p className="text-amber-700 dark:text-amber-300" role="status">
          {missing.map(([, label, hint]) => `${label}${hint}`).join("；")}。
        </p>
      )}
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
          锁定。重做分镜时，这一场保持不动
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
