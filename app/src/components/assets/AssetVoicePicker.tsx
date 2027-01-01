"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { NO_ELDER_MALE_VOICE, VoiceOptions } from "@/components/voice-options";
import { currentVoiceId, findCatalogVoice } from "@/lib/voice-catalog";
import { fishVoiceReference, voiceFamilyOf } from "@/lib/tts-voice";
import { Button } from "@/components/ui/button";
import { ASSET_INPUT, assetRequest, assetUrl } from "./asset-api";
import type { AssetSnapshot } from "@/lib/assets/types";

type Preview = {
  status: string;
  result?: { audioUrl?: string };
  error?: string;
};
const PREVIEW_TEXT = "这件事，我想听听你的看法。";

function getRememberedPreview(voiceId: string) {
  if (typeof window === "undefined") return "";
  return sessionStorage.getItem(`asset-voice-preview:${voiceId}`) ?? "";
}

function VoicePreview({
  voiceId,
  disabled,
}: {
  voiceId: string;
  disabled: boolean;
}) {
  const [taskId, setTaskId] = useState(() => getRememberedPreview(voiceId));
  const task = useQuery({
    queryKey: ["asset-voice-preview", taskId],
    queryFn: () =>
      assetRequest<Preview>(
        `/api/generate/tasks/${encodeURIComponent(taskId)}`
      ),
    enabled: !!taskId,
    retry: 1,
    refetchInterval: (query) =>
      ["PENDING", "PROCESSING"].includes(query.state.data?.status ?? "")
        ? 3000
        : false,
  });
  const start = useMutation({
    mutationFn: () =>
      assetRequest<{ taskId: string }>("/api/generate/tts", {
        text: PREVIEW_TEXT,
        voiceId,
        voiceProvider: voiceFamilyOf(voiceId),
      }),
    onSuccess: ({ taskId }) => {
      setTaskId(taskId);
      sessionStorage.setItem(`asset-voice-preview:${voiceId}`, taskId);
    },
  });
  const busy =
    start.isPending ||
    (!!taskId &&
      !task.error &&
      (!task.data || ["PENDING", "PROCESSING"].includes(task.data.status)));
  const error =
    start.error?.message ??
    task.error?.message ??
    (task.data?.status === "FAILED"
      ? task.data.error || "试听生成失败，请重试。"
      : "");
  const url = task.data?.result?.audioUrl;
  return (
    <div className="space-y-2">
      {url && (
        <audio
          className="w-full"
          controls
          preload="none"
          src={url}
          aria-label="角色音色试听"
        />
      )}
      {!url && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || busy}
          onClick={() => {
            if (task.error && taskId) void task.refetch();
            else start.mutate();
          }}
        >
          {busy && <Loader2 size={16} className="animate-spin" />}
          {busy
            ? "正在生成音色试听…"
            : task.error
              ? "重新读取试听状态"
              : error
                ? "重试生成试听"
                : "生成试听"}
        </Button>
      )}
      {!url && !busy && !task.error && (
        <p className="text-muted-foreground text-xs">
          每 100 字 2 积分，一段试听一般 2 积分，以实际扣费为准。
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}{" "}
          {error.includes("语音模型") && (
            <Link className="underline" href="/settings/ai-models">
              打开模型设置
            </Link>
          )}
        </p>
      )}
    </div>
  );
}

const FISH_PREFIX = "fish:";

export function AssetVoicePicker({
  voiceId,
  disabled = false,
  onChange,
}: {
  voiceId: string;
  disabled?: boolean;
  onChange: (voiceId: string) => void;
}) {
  const preset = findCatalogVoice(voiceId);
  const fish = voiceId.startsWith(FISH_PREFIX);
  const known = preset || fishVoiceReference(voiceId);
  return (
    <div className="space-y-2">
      <label className="block space-y-1 text-sm">
        <span>角色音色</span>
        <select
          className={ASSET_INPUT}
          value={fish ? FISH_PREFIX : currentVoiceId(voiceId)}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">稍后选择</option>
          {voiceId && !preset && !fish && (
            <option value={voiceId}>当前音色</option>
          )}
          <VoiceOptions />
          <option value={FISH_PREFIX}>Fish Audio 音色</option>
        </select>
      </label>
      {!fish && (
        <p className="text-muted-foreground text-xs">{NO_ELDER_MALE_VOICE}</p>
      )}
      {fish && (
        <label className="block space-y-1 text-sm">
          <span>Fish Audio 声音编号</span>
          <input
            className={ASSET_INPUT}
            value={voiceId.slice(FISH_PREFIX.length)}
            maxLength={64}
            disabled={disabled}
            placeholder="在 Fish Audio 声音页面的地址中复制"
            onChange={(event) =>
              onChange(FISH_PREFIX + event.target.value.trim())
            }
          />
        </label>
      )}
      {known && (
        <VoicePreview key={voiceId} voiceId={voiceId} disabled={disabled} />
      )}
    </div>
  );
}

export function AssetVoiceSettings({
  asset,
  disabled,
  onSaved,
}: {
  asset: AssetSnapshot;
  disabled: boolean;
  onSaved: (asset: AssetSnapshot) => Promise<void>;
}) {
  const [draft, setDraft] = useState<{
    voiceId: string;
    voiceDirection: string;
    version: number;
  }>();
  const voiceId = draft?.voiceId ?? asset.voice?.voiceId ?? "";
  const voiceDirection =
    draft?.voiceDirection ?? asset.voice?.voiceDirection ?? "";
  const save = useMutation({
    mutationFn: () =>
      assetRequest<AssetSnapshot>(
        `${assetUrl(asset.id)}/voice`,
        {
          expectedVersion: draft?.version ?? asset.version,
          voiceId,
          voiceDirection,
        },
        "PATCH"
      ),
    onSuccess: async (next) => {
      await onSaved(next);
      setDraft(undefined);
    },
  });
  const update = (fields: Partial<NonNullable<typeof draft>>) => {
    save.reset();
    setDraft({
      voiceId,
      voiceDirection,
      version: draft?.version ?? asset.version,
      ...fields,
    });
  };
  return (
    <form
      className="border-border space-y-3 border-b pb-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft && !disabled && !save.isPending) save.mutate();
      }}
    >
      <h3 className="font-medium">角色声音</h3>
      <AssetVoicePicker
        voiceId={voiceId}
        disabled={disabled || save.isPending}
        onChange={(next) => update({ voiceId: next })}
      />
      <label className="block space-y-1 text-sm">
        <span>声音与表演备注</span>
        <input
          className={ASSET_INPUT}
          value={voiceDirection}
          maxLength={500}
          disabled={disabled || save.isPending}
          onChange={(event) => update({ voiceDirection: event.target.value })}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={!draft || disabled || save.isPending}
        >
          {save.isPending && <Loader2 size={16} className="animate-spin" />}
          {save.isPending ? "正在保存角色声音…" : "保存角色声音"}
        </Button>
        {draft && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={save.isPending}
            onClick={() => {
              setDraft(undefined);
              save.reset();
            }}
          >
            载入已保存声音
          </Button>
        )}
      </div>
      {save.error && (
        <p role="alert" className="text-destructive text-sm">
          {save.error.message}
        </p>
      )}
      {save.data && (
        <p role="status" className="text-muted-foreground text-sm">
          角色声音已保存。
        </p>
      )}
    </form>
  );
}
