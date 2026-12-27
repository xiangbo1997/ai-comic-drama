"use client";

import { resolveIdentity } from "@/lib/episode-identity";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { VideoBoardShot } from "@/lib/video-board-direction";
import {
  formatTimedDirectionCues,
  type TimedDirectionState,
} from "@/lib/timed-storyboard-direction";
import { handLabels } from "@/lib/shot-continuity";

const box =
  "bg-background mt-1 w-full min-w-0 rounded-md border px-2 py-1.5 min-h-10 text-sm";
type Boundary = "stateBefore" | "stateAfter";
type Prop = TimedDirectionState["props"][number];
type Character = TimedDirectionState["characters"][number];

function TextField({
  name,
  value,
  onChange,
  max = 200,
  optional = false,
}: {
  name: string;
  value?: string | null;
  onChange: (value: string) => void;
  max?: number;
  optional?: boolean;
}) {
  // 必填字段允许输入过程暂时留空，避免自动保存时写入无效状态。
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="block min-w-0 text-xs">
      {name}
      <input
        className={box}
        maxLength={max}
        value={draft ?? value ?? ""}
        onChange={(event) => {
          setDraft(event.target.value);
          const next = event.target.value.trim();
          if (optional || next) onChange(next);
        }}
        onBlur={() => setDraft(null)}
      />
      {!optional && draft !== null && !draft.trim() && (
        <span className="text-muted-foreground">
          此项必填，留空将沿用上次内容。
        </span>
      )}
    </label>
  );
}

export function VideoBoardContinuity({
  shot,
  patch,
}: {
  shot: VideoBoardShot;
  patch: (fields: Partial<VideoBoardShot>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [boundary, setBoundary] = useState<Boundary>("stateBefore");
  const [newName, setNewName] = useState("");
  const state = shot[boundary];
  const opening = boundary === "stateBefore";
  const other = opening ? shot.stateAfter : shot.stateBefore;
  const props = state?.props ?? [];
  const actors = state?.characters ?? [];
  function update(changes: Partial<TimedDirectionState>) {
    patch({
      [boundary]: {
        background: "未指定",
        locationId: shot.continuityPlan?.locationId,
        continuityGroupId: shot.continuityPlan?.continuityGroupId,
        light: shot.light?.trim() || "未指定",
        characters: actors,
        props,
        ...state,
        ...changes,
      },
    });
  }
  function propAt(index: number, change: Partial<Prop>) {
    update({
      props: props.map((item, i) =>
        i === index ? { ...item, ...change } : item
      ),
    });
  }
  function actorAt(index: number, change: Partial<Character>) {
    update({
      characters: actors.map((item, i) =>
        i === index ? { ...item, ...change } : item
      ),
    });
  }
  function add(kind: "character" | "prop") {
    const name = newName.trim();
    if (!name) return;
    if (kind === "prop")
      update({
        props: [
          ...props,
          { name, holder: null, position: "未指定", state: "未指定" },
        ],
      });
    else
      update({
        characters: [
          ...actors,
          {
            name,
            characterId: resolveIdentity(name, shot.continuityPlan?.cast ?? [])
              ?.id,
            position: "未指定",
            facing: "未指定",
            gaze: "未指定",
            pose: "未指定",
          },
        ],
      });
    setNewName("");
  }
  const audio = shot.cues?.audio;
  return (
    <div className="min-w-0 space-y-2 text-xs">
      {shot.cues && (
        <p className="bg-muted rounded p-2 leading-5 break-words whitespace-pre-wrap">
          {formatTimedDirectionCues(shot.cues)}
        </p>
      )}
      {audio &&
        (audio.speechStartMs !== undefined ||
          audio.speechEndMs !== undefined) && (
          <div className="grid grid-cols-2 gap-2">
            {(["speechStartMs", "speechEndMs"] as const).map((key) => (
              <label key={key} className="min-w-0">
                {key === "speechStartMs" ? "对白开始" : "对白结束"}（镜内毫秒）
                <input
                  type="number"
                  min={key === "speechStartMs" ? 0 : 1}
                  step={1}
                  className={box}
                  value={audio[key] ?? ""}
                  onChange={(event) => {
                    const next = event.target.value
                      ? Number(event.target.value)
                      : undefined;
                    if (
                      next !== undefined &&
                      (!Number.isInteger(next) ||
                        next < (key === "speechStartMs" ? 0 : 1))
                    )
                      return;
                    patch({
                      cues: { ...shot.cues, audio: { ...audio, [key]: next } },
                    });
                  }}
                />
              </label>
            ))}
          </div>
        )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "收起连戏状态" : "编辑入镜和镜末状态"}
      </Button>
      {open && (
        <section
          aria-label="连戏状态"
          className="min-w-0 space-y-3 rounded-md border p-2"
        >
          <p className="text-muted-foreground leading-5">
            左右手以演员自身为准。同一件道具跨镜沿用同一编号，不同手机用不同编号。编号仅供核对，不作为资产授权。
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={opening ? "default" : "outline"}
              aria-pressed={opening}
              onClick={() => setBoundary("stateBefore")}
            >
              入镜状态
            </Button>
            <Button
              type="button"
              size="sm"
              variant={opening ? "outline" : "default"}
              aria-pressed={!opening}
              onClick={() => setBoundary("stateAfter")}
            >
              镜末状态
            </Button>
            {!state && other && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => patch({ [boundary]: structuredClone(other) })}
              >
                {opening ? "用镜末状态填写入镜" : "用入镜状态填写镜末"}
              </Button>
            )}
          </div>
          <div key={boundary} className="min-w-0 space-y-3">
            <p>
              这里只编辑导演预期。未手持请选择“未手持”，不知道谁持有时保留待核对。
            </p>
            {!state && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => update({})}
              >
                填写{opening ? "入镜" : "镜末"}状态
              </Button>
            )}
            {state && (
              <div className="grid grid-cols-2 gap-2">
                <TextField
                  name="地点编号"
                  max={160}
                  optional
                  value={state.locationId}
                  onChange={(v) => update({ locationId: v || undefined })}
                />
                <TextField
                  name="连续组"
                  max={160}
                  optional
                  value={state.continuityGroupId}
                  onChange={(v) =>
                    update({ continuityGroupId: v || undefined })
                  }
                />
                {opening && (
                  <>
                    <TextField
                      name="转场或时间跳跃依据"
                      optional
                      value={state.resetReason}
                      onChange={(v) => update({ resetReason: v || undefined })}
                    />
                    <TextField
                      name="换轴原因"
                      optional
                      value={state.axisChangeReason}
                      onChange={(v) =>
                        update({ axisChangeReason: v || undefined })
                      }
                    />
                  </>
                )}
              </div>
            )}
            {state && (
              <div className="grid grid-cols-2 gap-2">
                <TextField
                  name="场景背景"
                  value={state.background}
                  max={400}
                  onChange={(background) => update({ background })}
                />
                <TextField
                  name="场景光线"
                  value={state.light}
                  onChange={(light) => update({ light })}
                />
              </div>
            )}
            {actors.map((actor, i) => (
              <fieldset
                key={`actor-${i}`}
                className="min-w-0 space-y-2 border-t pt-2"
              >
                <legend className="max-w-full font-medium break-all">
                  {actor.name}
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  <label className="min-w-0">
                    人物档案
                    <select
                      className={box}
                      value={actor.characterId ?? ""}
                      onChange={(event) =>
                        actorAt(i, {
                          characterId: event.target.value || undefined,
                        })
                      }
                    >
                      <option value="">待绑定</option>
                      {shot.continuityPlan?.cast.map((person) => (
                        <option key={person.id} value={person.id}>
                          {person.name} · {person.id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <TextField
                    name="空间锚点"
                    max={160}
                    optional
                    value={actor.anchorId}
                    onChange={(v) => actorAt(i, { anchorId: v || undefined })}
                  />
                  <label className="min-w-0">
                    画面方位
                    <select
                      className={box}
                      value={actor.screenSide ?? ""}
                      onChange={(event) =>
                        actorAt(i, {
                          screenSide: (event.target.value ||
                            undefined) as Character["screenSide"],
                        })
                      }
                    >
                      <option value="">待确认</option>
                      <option value="left">画左</option>
                      <option value="center">画中</option>
                      <option value="right">画右</option>
                      <option value="out">画外</option>
                    </select>
                  </label>
                  <TextField
                    name="角色实例编号"
                    optional
                    max={160}
                    value={actor.instanceId}
                    onChange={(v) => actorAt(i, { instanceId: v || undefined })}
                  />
                  {!opening && (
                    <TextField
                      name="走位依据"
                      optional
                      value={actor.movementReason}
                      onChange={(v) =>
                        actorAt(i, { movementReason: v || undefined })
                      }
                    />
                  )}
                  <TextField
                    name="站位"
                    value={actor.position}
                    onChange={(position) => actorAt(i, { position })}
                  />
                  <TextField
                    name="朝向"
                    value={actor.facing}
                    onChange={(facing) => actorAt(i, { facing })}
                  />
                  {(["leftHand", "rightHand"] as const).map((hand) => {
                    const v = actor[hand];
                    return (
                      <TextField
                        key={hand}
                        name={hand === "leftHand" ? "演员左手" : "演员右手"}
                        optional
                        max={300}
                        value={Array.isArray(v) ? v.join("、") || "空手" : v}
                        onChange={(text) =>
                          actorAt(i, { [hand]: text || undefined })
                        }
                      />
                    );
                  })}
                  <TextField
                    name="姿态"
                    value={actor.pose}
                    onChange={(pose) => actorAt(i, { pose })}
                  />
                  <TextField
                    name="视线方向"
                    value={actor.gaze}
                    onChange={(gaze) => actorAt(i, { gaze })}
                  />
                  <TextField
                    name="视线目标"
                    optional
                    max={100}
                    value={actor.gazeTarget}
                    onChange={(v) => actorAt(i, { gazeTarget: v || undefined })}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    update({ characters: actors.filter((_, n) => i !== n) })
                  }
                >
                  移除此角色状态
                </Button>
              </fieldset>
            ))}
            {props.map((prop, i) => (
              <fieldset
                key={`prop-${i}`}
                className="min-w-0 space-y-2 border-t pt-2"
              >
                <legend className="max-w-full font-medium break-all">
                  {prop.name}
                </legend>
                <div className="grid grid-cols-2 gap-2">
                  <TextField
                    name="道具实例编号"
                    optional
                    max={160}
                    value={prop.instanceId}
                    onChange={(v) => propAt(i, { instanceId: v || undefined })}
                  />
                  {!prop.holders && (
                    <>
                      <TextField
                        name="持有人（可留空）"
                        optional
                        max={100}
                        value={prop.holder}
                        onChange={(v) => propAt(i, { holder: v || null })}
                      />
                      <label className="min-w-0">
                        持物手
                        <select
                          className={box}
                          value={prop.hand ?? "unknown"}
                          onChange={(e) =>
                            propAt(i, { hand: e.target.value as Prop["hand"] })
                          }
                        >
                          {Object.entries(handLabels).map(([key, text]) => (
                            <option value={key} key={key}>
                              {text}
                            </option>
                          ))}
                        </select>
                      </label>
                    </>
                  )}
                  {prop.holders?.map((h, n) => (
                    <div
                      key={n}
                      className="col-span-2 flex flex-wrap items-end gap-2"
                    >
                      <TextField
                        name={"持有人 " + (n + 1)}
                        max={100}
                        value={h.name}
                        onChange={(name) =>
                          propAt(i, {
                            holders: prop.holders?.map((item, j) =>
                              j === n ? { ...item, name } : item
                            ),
                          })
                        }
                      />
                      <label className="min-w-0">
                        持物手 {n + 1}
                        <select
                          className={box}
                          value={h.hand}
                          onChange={(event) =>
                            propAt(i, {
                              holders: prop.holders?.map((item, j) =>
                                j === n
                                  ? {
                                      ...item,
                                      hand: event.target.value as typeof h.hand,
                                    }
                                  : item
                              ),
                            })
                          }
                        >
                          <option value="left">左手</option>
                          <option value="right">右手</option>
                          <option value="both">双手</option>
                        </select>
                      </label>
                      <Button
                        size="sm"
                        type="button"
                        variant="ghost"
                        onClick={() =>
                          propAt(i, {
                            holders:
                              prop.holders!.length === 1
                                ? undefined
                                : prop.holders!.filter((_, j) => j !== n),
                          })
                        }
                      >
                        移除持有人
                      </Button>
                    </div>
                  ))}
                  <div className="col-span-2 flex flex-wrap gap-2">
                    {prop.holders && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          propAt(i, {
                            holders: undefined,
                            holder: null,
                            hand: "none",
                          })
                        }
                      >
                        改为未手持
                      </Button>
                    )}
                    {shot.continuityPlan?.cast.map((person) => {
                      const hand = prop.hand;
                      const first =
                        prop.holder &&
                        hand &&
                        hand !== "none" &&
                        hand !== "unknown"
                          ? [{ name: prop.holder, hand }]
                          : [];
                      const holders = prop.holders ?? first;
                      if (
                        !holders.length ||
                        holders.length >= 8 ||
                        holders.some(
                          (h) =>
                            resolveIdentity(
                              h.name,
                              shot.continuityPlan?.cast ?? []
                            )?.id === person.id
                        )
                      )
                        return null;
                      return (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          key={person.id}
                          onClick={() =>
                            propAt(i, {
                              holder: null,
                              hand: undefined,
                              holders: [
                                ...holders,
                                { name: person.name, hand: "right" },
                              ],
                            })
                          }
                        >
                          添加{person.name}右手共持
                        </Button>
                      );
                    })}
                  </div>
                  <TextField
                    name={opening ? "换件依据" : "移动或交接依据"}
                    optional
                    value={prop.movementReason}
                    onChange={(v) =>
                      propAt(i, { movementReason: v || undefined })
                    }
                  />
                  <TextField
                    name="道具位置"
                    value={prop.position}
                    onChange={(position) => propAt(i, { position })}
                  />
                  <TextField
                    name="道具朝向"
                    optional
                    value={prop.orientation}
                    onChange={(v) => propAt(i, { orientation: v || undefined })}
                  />
                  <TextField
                    name="道具状态"
                    value={prop.state}
                    onChange={(v) => propAt(i, { state: v })}
                  />
                  {(
                    [
                      ["isOpen", "是否打开"],
                      ["inUse", "是否使用中"],
                      ["handover", "是否已交接"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="min-w-0">
                      {label}
                      <select
                        className={box}
                        value={prop[key] === undefined ? "" : String(prop[key])}
                        onChange={(e) =>
                          propAt(i, {
                            [key]: e.target.value
                              ? e.target.value === "true"
                              : undefined,
                          })
                        }
                      >
                        <option value="">待核对</option>
                        <option value="true">是</option>
                        <option value="false">否</option>
                      </select>
                    </label>
                  ))}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    update({ props: props.filter((_, n) => i !== n) })
                  }
                >
                  移除此道具状态
                </Button>
              </fieldset>
            ))}
          </div>
          <label className="block min-w-0">
            新角色或道具名称
            <input
              className={box}
              maxLength={100}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!newName.trim() || actors.length >= 50}
              onClick={() => add("character")}
            >
              添加角色状态
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!newName.trim() || props.length >= 50}
              onClick={() => add("prop")}
            >
              添加道具状态
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
