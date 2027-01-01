"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import { ASSET_KIND_NAMES } from "@/lib/assets/library";
import type { AssetKind, AssetSnapshot } from "@/lib/assets/types";
import { voiceFamilyOf } from "@/lib/tts-voice";
import {
  assignVoices,
  castingFromText,
  voiceDisplayName,
} from "@/lib/voice-casting";
import { ASSET_INPUT, assetRequest } from "./asset-api";

/** 新角色先配一个合适的声音，之后可以在卡上换。 */
function castVoice(name: string, look: string) {
  const voiceId = assignVoices([
    { id: name, ...castingFromText(name, [`${name}：${look}`]) },
  ]).get(name);
  return voiceId
    ? {
        voiceId,
        voiceProvider: voiceFamilyOf(voiceId),
        voiceName: voiceDisplayName(voiceId) ?? "",
      }
    : {};
}

/** 新建一样素材：类型、名字、样子，别的都自动。 */
export function NewAssetForm({
  kind: initialKind = "character",
  workspaceId,
  episode,
  lookOptional = false,
  onSaved,
}: {
  kind?: AssetKind;
  workspaceId?: string;
  episode?: number;
  lookOptional?: boolean;
  onSaved: (saved: {
    name: string;
    kind: AssetKind;
    asset?: AssetSnapshot;
  }) => Promise<void>;
}) {
  const client = useQueryClient();
  const [kind, setKind] = useState(initialKind);
  const [name, setName] = useState("");
  const [look, setLook] = useState("");
  const [operationId] = useState(() => crypto.randomUUID());
  const write = useMutation({
    mutationFn: () =>
      assetRequest<{ description: string }>("/api/assets/episode-make", {
        action: "write-look",
        name: name.trim(),
        kind,
        facts: look.trim().slice(0, 4000),
        ...(workspaceId && { workspaceId, episode }),
      }),
    onSuccess: ({ description }) => setLook(description),
  });
  const save = useMutation({
    mutationFn: async () => {
      const saved = { name: name.trim(), kind };
      const asset = look.trim()
        ? await assetRequest<AssetSnapshot>("/api/assets", {
            ...saved,
            definition: {
              description: look.trim(),
              ...(kind === "character" && castVoice(saved.name, look)),
            },
            source: { kind: "manual", ...(workspaceId && { workspaceId }) },
            operationId,
          })
        : undefined;
      await client.invalidateQueries({ queryKey: ["assets"] });
      await onSaved({ ...saved, asset });
    },
  });
  const busy = write.isPending || save.isPending;
  const error = save.error ?? write.error;
  return (
    <form
      className="space-y-4 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <fieldset className="grid grid-cols-3 gap-2" disabled={busy}>
        <legend className="sr-only">类型</legend>
        {(Object.keys(ASSET_KIND_NAMES) as AssetKind[]).map((value) => (
          <label
            key={value}
            className="border-border has-checked:border-primary has-checked:bg-primary/10 flex min-h-11 cursor-pointer items-center justify-center rounded-lg border focus-within:ring-2"
          >
            <input
              type="radio"
              name="kind"
              className="sr-only"
              checked={kind === value}
              onChange={() => setKind(value)}
            />
            {ASSET_KIND_NAMES[value]}
          </label>
        ))}
      </fieldset>
      <label className="block space-y-1">
        <span>名字</span>
        <input
          className={`${ASSET_INPUT} min-h-11`}
          value={name}
          maxLength={100}
          required
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="block space-y-1">
        <span>
          {kind === "character" ? "长相和打扮" : "样子"}
          {lookOptional && "（可以不写）"}
        </span>
        <textarea
          className={`${ASSET_INPUT} min-h-28`}
          value={look}
          maxLength={16000}
          required={!lookOptional}
          disabled={busy}
          placeholder={
            kind === "character"
              ? "比如：六十多岁，头发花白，穿旧棉袄"
              : kind === "location"
                ? "比如：老式客厅，木沙发，窗户朝南"
                : "比如：发白的信纸，折过很多次"
          }
          onChange={(event) => setLook(event.target.value)}
        />
      </label>
      <p className="text-muted-foreground text-xs">
        “AI 帮我写样子”用你自己的文字模型，不花积分。写好后可以再改。
      </p>
      {error && (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className={`${button} min-h-11`}
          disabled={busy || !name.trim()}
          onClick={() => write.mutate()}
        >
          {write.isPending ? "正在写…" : "AI 帮我写样子"}
        </button>
        <button
          type="submit"
          className={`${primary} min-h-11`}
          disabled={busy || !name.trim() || (!lookOptional && !look.trim())}
        >
          {save.isPending ? "正在保存…" : "加进来"}
        </button>
      </div>
    </form>
  );
}
