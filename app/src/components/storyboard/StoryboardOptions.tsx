"use client";

import { WRITING_INPUT as input } from "@/components/screenplay/writing-api";
import {
  additionalTimedSkills,
  timedClipDurations,
  timedSkills,
  type TimedOptions,
} from "@/lib/timed-storyboard";

export function StoryboardOptions({
  options,
  onChange,
}: {
  options: TimedOptions;
  onChange: (patch: Partial<TimedOptions>) => void;
}) {
  return (
    <div className="space-y-3 border-t pt-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label>
          分镜类型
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
          每段最长
          <select
            className={input}
            value={options.clipSec}
            disabled={options.skill === "seedance_15"}
            onChange={(event) =>
              onChange({
                clipSec: Number(event.target.value) as TimedOptions["clipSec"],
              })
            }
          >
            {timedClipDurations.map((key) => (
              <option key={key} value={key}>
                {key} 秒
              </option>
            ))}
          </select>
        </label>
        <label>
          节奏
          <select
            className={input}
            value={options.rhythm}
            onChange={(event) =>
              onChange({ rhythm: event.target.value as TimedOptions["rhythm"] })
            }
          >
            <option value="standard">标准</option>
            <option value="quick">紧凑</option>
            <option value="hold">留白</option>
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
        <label>
          画幅
          <select
            className={input}
            value={options.aspect}
            onChange={(event) =>
              onChange({
                aspect: event.target.value === "16:9" ? "16:9" : "9:16",
              })
            }
          >
            <option value="9:16">竖屏 9:16</option>
            <option value="16:9">横屏 16:9</option>
          </select>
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
        台词和内心独白始终用原文。每段不超过所选秒数，视频模型能拍多长以实际通道为准。
      </p>
    </div>
  );
}
