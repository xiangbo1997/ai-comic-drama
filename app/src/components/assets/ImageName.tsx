"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import { assetImageName } from "@/lib/assets/image-name";
import type {
  AssetMediaSnapshot,
  AssetSnapshot,
  AssetVariantSnapshot,
} from "@/lib/assets/types";
import { ASSET_INPUT, assetRequest } from "./asset-api";

/** 一张图的名字，能当场改。 */
export function EditableName({
  name,
  custom,
  disabled,
  onSave,
}: {
  name: string;
  /** 作者自己起的名字，可以用回自动的。 */
  custom?: boolean;
  disabled?: boolean;
  onSave: (name: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<string>();
  const save = useMutation({
    mutationFn: onSave,
    onSuccess: () => setDraft(undefined),
  });
  if (draft === undefined)
    return (
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-sm">
        <span className="min-w-0 font-medium break-words">{name}</span>
        <button
          type="button"
          className="text-muted-foreground min-h-9 text-xs underline disabled:opacity-50"
          aria-label={`给“${name}”改名`}
          disabled={disabled}
          onClick={() => {
            save.reset();
            setDraft(name);
          }}
        >
          改名
        </button>
      </p>
    );
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (draft.trim() === name) setDraft(undefined);
        else if (draft.trim()) save.mutate(draft.trim());
      }}
    >
      <input
        className={`${ASSET_INPUT} min-h-10`}
        aria-label="这张图叫什么"
        autoFocus
        maxLength={40}
        value={draft}
        disabled={save.isPending}
        onChange={(event) =>
          setDraft(event.target.value.replace(/[@＠]/gu, ""))
        }
        onKeyDown={(event) => event.key === "Escape" && setDraft(undefined)}
      />
      {save.error && (
        <p role="alert" className="text-destructive text-xs">
          {save.error.message}
        </p>
      )}
      <div className="flex flex-wrap gap-2 text-xs">
        <button
          className={`${button} min-h-9`}
          disabled={save.isPending || !draft.trim()}
        >
          {save.isPending ? "正在保存…" : "保存名字"}
        </button>
        <button
          type="button"
          className="min-h-9 px-1 underline"
          disabled={save.isPending}
          onClick={() => setDraft(undefined)}
        >
          取消
        </button>
        {custom && (
          <button
            type="button"
            className="min-h-9 px-1 underline"
            disabled={save.isPending}
            onClick={() => save.mutate("")}
          >
            用回自动的名字
          </button>
        )}
      </div>
    </form>
  );
}

/** 素材库里一张图的名字。 */
export function ImageName({
  asset,
  look,
  image,
  onChanged,
}: {
  asset: AssetSnapshot;
  look: AssetVariantSnapshot;
  image: AssetMediaSnapshot;
  onChanged: () => Promise<unknown>;
}) {
  return (
    <EditableName
      key={image.id}
      name={assetImageName(asset, asset.revision.variants, look, image)}
      custom={!!image.name}
      onSave={async (name) => {
        await assetRequest("/api/assets/episode-make", {
          action: "rename-image",
          assetId: asset.id,
          mediaId: image.id,
          name,
        });
        await onChanged();
      }}
    />
  );
}
