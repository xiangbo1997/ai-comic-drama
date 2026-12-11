"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  fetchTags,
  generateDescription,
  type CharacterFormData,
} from "@/app/(dashboard)/characters/components/constants";
import { CreateCharacterModal } from "@/app/(dashboard)/characters/components/CreateCharacterModal";
import {
  isAppearanceEmpty,
  toAppearanceFormData,
} from "@/components/appearance-editor";
import { Button } from "@/components/ui/button";
import type { AssetSnapshot } from "@/lib/assets/types";
import { ASSET_PANEL, assetRequest, assetUrl } from "./asset-api";

export function LibraryCharacterCreation({
  importHref,
  onSaved,
  onDirty,
  onClose,
}: {
  importHref: string;
  onSaved: (asset: AssetSnapshot) => void;
  onDirty: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<CharacterFormData>({
    name: "",
    gender: "female",
    age: "",
    description: "",
    voiceId: "",
    voiceProvider: "volcano",
    tagIds: [],
    appearance: toAppearanceFormData(null),
  });
  const [expanded, setExpanded] = useState(false);
  const [operationId] = useState(() => crypto.randomUUID());
  const [savedAssetId, setSavedAssetId] = useState("");
  const tags = useQuery({ queryKey: ["tags"], queryFn: fetchTags });
  const update = (next: CharacterFormData) => {
    setForm(next);
    onDirty(true);
  };
  const description = useMutation({
    mutationFn: generateDescription,
    onSuccess: (result) => {
      setForm((previous) => ({ ...previous, description: result.description }));
      onDirty(true);
    },
  });
  const creating = useRef(false);
  const create = useMutation({
    mutationFn: async () => {
      const id =
        savedAssetId ||
        (
          await assetRequest<{ assetId: string }>("/api/characters", {
            ...form,
            appearance: isAppearanceEmpty(form.appearance)
              ? undefined
              : form.appearance,
            libraryOperationId: operationId,
          })
        ).assetId;
      if (!id) throw new Error("创建回执缺少资产标识，请重试读取");
      setSavedAssetId(id);
      return assetRequest<AssetSnapshot>(assetUrl(id));
    },
    onSuccess: onSaved,
    onSettled: () => {
      creating.current = false;
    },
  });

  return (
    <CreateCharacterModal
      formData={form}
      onFormDataChange={update}
      showAppearanceEditor={expanded}
      onToggleAppearanceEditor={() => setExpanded((current) => !current)}
      tags={tags.data ?? []}
      onClose={onClose}
      onCreate={() => {
        if (creating.current) return;
        creating.current = true;
        create.mutate();
      }}
      createPending={create.isPending}
      createError={create.error?.message}
      importHref={importHref}
      generateDescriptionMutation={description}
    />
  );
}

type LegacyCharacterPage = {
  items: { id: string; name: string; description: string | null }[];
  nextCursor: string | null;
};

export function LegacyCharacters({
  search,
  onPrepared,
}: {
  search: string;
  onPrepared: (asset: AssetSnapshot) => void;
}) {
  const [cursor, setCursor] = useState("");
  const query = useQuery({
    queryKey: ["characters", "unlinked", search, cursor],
    queryFn: () =>
      assetRequest<LegacyCharacterPage>(
        `/api/characters?${new URLSearchParams({
          unlinked: "1",
          limit: "12",
          search,
          ...(cursor ? { cursor } : {}),
        })}`
      ),
    retry: false,
  });
  const prepare = useMutation({
    mutationFn: (characterId: string) =>
      assetRequest<AssetSnapshot>("/api/assets/legacy-character", {
        characterId,
      }),
    onSuccess: onPrepared,
  });
  return (
    <section className={`${ASSET_PANEL} space-y-3`} aria-label="已有角色">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">已有角色</h2>
        <Button asChild variant="outline" size="sm">
          <Link href="/characters">管理已有角色、音色和标签</Link>
        </Button>
      </div>
      {query.isPending && <p role="status">正在读取已有角色…</p>}
      {query.error && <p role="alert">{query.error.message}</p>}
      {prepare.error && (
        <p role="alert" className="text-destructive">
          {prepare.error.message}
        </p>
      )}
      {query.data?.items.map((character) => (
        <div
          key={character.id}
          className="border-border flex flex-wrap items-center justify-between gap-2 border-t pt-3"
        >
          <span className="break-words">{character.name}</span>
          <Button
            size="sm"
            variant="outline"
            disabled={prepare.isPending}
            onClick={() => prepare.mutate(character.id)}
          >
            {prepare.isPending && prepare.variables === character.id
              ? "正在准备定妆…"
              : "准备定妆与换装"}
          </Button>
        </div>
      ))}
      {(cursor || query.data?.nextCursor) && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={!cursor}
            onClick={() => setCursor("")}
          >
            返回第一页
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!query.data?.nextCursor}
            onClick={() => setCursor(query.data?.nextCursor ?? "")}
          >
            下一页已有角色
          </Button>
        </div>
      )}
    </section>
  );
}
