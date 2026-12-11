"use client";

import { ASSET_IMAGE_RATIOS } from "@/lib/assets/image-options";
import {
  storyboardAssetRatio,
  type StoryboardAssetCandidate,
} from "@/lib/assets/storyboard-intake";
import type { AssetKind } from "@/lib/assets/types";
import { AssetVoicePicker } from "./AssetVoicePicker";
import { ASSET_INPUT, ASSET_LABEL } from "./asset-api";

type Candidate = StoryboardAssetCandidate & {
  included: boolean;
  draftId: string;
};
const kindOptions = Object.entries(ASSET_LABEL) as [AssetKind, string][];

export function AssetCreationCandidates({
  candidates,
  disabled,
  onChange,
}: {
  candidates: Candidate[];
  disabled: boolean;
  onChange: (id: string, update: Partial<Candidate>) => void;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {candidates.map((candidate) => (
        <fieldset
          key={candidate.draftId}
          disabled={disabled}
          className="border-border min-w-0 space-y-3 rounded-lg border p-3"
        >
          <legend className="max-w-full px-1 text-sm font-semibold break-words">
            {candidate.name || "补充资产"}
          </legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={candidate.included}
              onChange={(event) =>
                onChange(candidate.draftId, { included: event.target.checked })
              }
            />
            纳入本次保存
          </label>
          {candidate.included && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1 text-sm">
                  <span>类型</span>
                  <select
                    className={ASSET_INPUT}
                    value={candidate.kind}
                    onChange={(event) => {
                      const kind = event.target.value as AssetKind;
                      onChange(candidate.draftId, {
                        kind,
                        aspectRatio: storyboardAssetRatio(kind, candidate.name),
                      });
                    }}
                  >
                    {kindOptions.map(([kind, label]) => (
                      <option key={kind} value={kind}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-sm">
                  <span>画幅</span>
                  <select
                    className={ASSET_INPUT}
                    value={candidate.aspectRatio}
                    onChange={(event) =>
                      onChange(candidate.draftId, {
                        aspectRatio: event.target
                          .value as StoryboardAssetCandidate["aspectRatio"],
                      })
                    }
                  >
                    {ASSET_IMAGE_RATIOS.map((ratio) => (
                      <option key={ratio} value={ratio}>
                        {ratio}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block space-y-1 text-sm">
                <span>名称</span>
                <input
                  className={ASSET_INPUT}
                  value={candidate.name}
                  maxLength={120}
                  onChange={(event) => {
                    const name = event.target.value;
                    const oldRatio = storyboardAssetRatio(
                      candidate.kind,
                      candidate.name
                    );
                    onChange(candidate.draftId, {
                      name,
                      ...(candidate.aspectRatio === oldRatio
                        ? {
                            aspectRatio: storyboardAssetRatio(
                              candidate.kind,
                              name
                            ),
                          }
                        : {}),
                    });
                  }}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span>视觉设定</span>
                <textarea
                  className={ASSET_INPUT}
                  rows={3}
                  value={candidate.description}
                  maxLength={4500}
                  onChange={(event) =>
                    onChange(candidate.draftId, {
                      description: event.target.value,
                    })
                  }
                />
              </label>
              {candidate.kind === "prop" && (
                <label className="block space-y-1 text-sm">
                  <span>画面可见文字（选填）</span>
                  <textarea
                    className={ASSET_INPUT}
                    rows={2}
                    value={candidate.displayText ?? ""}
                    maxLength={500}
                    onChange={(event) =>
                      onChange(candidate.draftId, {
                        displayText: event.target.value,
                      })
                    }
                  />
                </label>
              )}
              {candidate.kind === "character" && (
                <>
                  <AssetVoicePicker
                    voiceId={candidate.voiceId ?? ""}
                    disabled={disabled}
                    onChange={(voiceId) =>
                      onChange(candidate.draftId, { voiceId })
                    }
                  />
                  {candidate.voiceDirection && (
                    <p className="text-muted-foreground text-xs break-words">
                      原分镜声音描述 · {candidate.voiceDirection}
                    </p>
                  )}
                </>
              )}
              {candidate.occurrences.length > 0 && (
                <p className="text-muted-foreground text-xs break-words">
                  出现于 {candidate.occurrences.slice(0, 3).join("、")}
                  {candidate.occurrences.length > 3
                    ? `等 ${candidate.occurrences.length} 场`
                    : ""}
                </p>
              )}
            </>
          )}
        </fieldset>
      ))}
    </div>
  );
}
