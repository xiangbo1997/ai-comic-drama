"use client";

import type { VideoClipLimit } from "@/lib/segment-planning";
import { WRITING_INPUT as input } from "@/components/screenplay/writing-api";
import { StoryboardBasics } from "./StoryboardBasics";
import {
  additionalTimedSkills,
  timedSkills,
  type TimedOptions,
} from "@/lib/timed-storyboard";

export function StoryboardOptions({
  options,
  basics = true,
  onChange,
  videoLimit,
}: {
  options: TimedOptions;
  videoLimit?: VideoClipLimit;
  /** 常用的三样已经在页面上时，这里不再放一遍。 */
  basics?: boolean;
  onChange: (patch: Partial<TimedOptions>) => void;
}) {
  return (
    <div className="space-y-3 border-t pt-3 text-sm">
      {basics && (
        <StoryboardBasics
          options={options}
          videoLimit={videoLimit}
          onChange={onChange}
        />
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label>
          拍法
          <select
            className={input}
            value={options.skill}
            onChange={(event) => {
              const skill = event.target.value as TimedOptions["skill"];
              onChange({
                skill,
                ...(skill === "seedance_15" ? { clipSec: 15 } : {}),
              });
            }}
          >
            {Object.entries(timedSkills).map(([key, skill]) => (
              <option value={key} key={key}>
                {skill.label}
              </option>
            ))}
          </select>
        </label>
        {options.skill === "seedance_15" && (
          <label>
            画面风格
            <select
              className={input}
              value={options.presentation ?? ""}
              onChange={(event) =>
                onChange({
                  presentation:
                    event.target.value === "realistic"
                      ? "realistic"
                      : event.target.value === "3d"
                        ? "3d"
                        : undefined,
                })
              }
            >
              <option value="">沿用原稿或项目</option>
              <option value="realistic">真人写实</option>
              <option value="3d">3D 漫</option>
            </select>
          </label>
        )}
        <label>
          故事类型
          <select
            className={input}
            value={options.route}
            onChange={(event) =>
              onChange({ route: event.target.value as TimedOptions["route"] })
            }
          >
            <option value="standard">普通剧情</option>
            <option value="family_business">家庭经营</option>
            <option value="cinematic">电影叙事</option>
          </select>
        </label>
        <label>
          每集最短秒数
          <input
            id="timed-min-seconds"
            className={input}
            type="number"
            min={1}
            max={600}
            value={options.minSec}
            onChange={(event) =>
              onChange({ minSec: Number(event.target.value) })
            }
          />
        </label>
        <label>
          每集最长秒数
          <input
            id="timed-max-seconds"
            className={input}
            type="number"
            min={1}
            max={600}
            value={options.maxSec}
            onChange={(event) =>
              onChange({ maxSec: Number(event.target.value) })
            }
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-4">
        {(
          [
            ["lighting", "补充灯光设计"],
            ["camera", "设计运镜"],
            ["dynamic", "加强动作表现"],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={options[key]}
              onChange={(event) => onChange({ [key]: event.target.checked })}
            />{" "}
            {label}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        <span>附加规则</span>
        {(Object.keys(additionalTimedSkills) as TimedOptions["additional"]).map(
          (key) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={options.additional.includes(key)}
                onChange={(event) =>
                  onChange({
                    additional: event.target.checked
                      ? [...options.additional, key]
                      : options.additional.filter((item) => item !== key),
                  })
                }
              />{" "}
              {additionalTimedSkills[key].label}
            </label>
          )
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        台词和内心独白始终用原文。
      </p>
    </div>
  );
}
