"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { assetRequest } from "@/components/assets/asset-api";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ASSET_INPUT } from "@/components/assets/asset-api";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import { ASSET_KIND_NAMES, assetsHref } from "@/lib/assets/library";
import { assetSetVoice, type AssetSetMember } from "@/lib/assets/sets";
import type { AssetKind } from "@/lib/assets/types";
import type {
  EpisodeBoardSource,
  VideoBoardCard,
  VideoBoardReference,
} from "@/lib/video-board";
import {
  assetSetMemberCandidates,
  type VideoBoardReferenceCandidate,
} from "@/lib/video-board-references";
import { EditableName } from "@/components/assets/ImageName";
import { assetNameKey } from "@/lib/video-board-import-assets";
import {
  addClipAsset,
  markUnused,
  removeClipAsset,
  swapClipAsset,
  imageLabel,
  renameClipAsset,
} from "@/lib/video-clip-assets";
import { VideoBoardImage } from "./VideoBoardImage";
import { boardReferenceImageHref } from "./references";

const KINDS = ["character", "location", "prop"] as const;
/** 这一段用到的人物、场景、道具：看得见、能换、能加，并写明哪几张真的会发给模型。 */
export function ClipAssets({
  projectId,
  card,
  members,
  warnings,
  unlisted,
  sentIds,
  limit,
  shot,
  work,
  episode,
  disabled,
  uploading,
  uploadError,
  onUpload,
  onChange,
  onError,
}: {
  projectId: string;
  card: VideoBoardCard;
  members: AssetSetMember[];
  warnings: EpisodeBoardSource["warnings"];
  /** 这一集要做哪些图还没整理过。 */
  unlisted?: boolean;
  /** 按当前模型真正会发出去的图。算不出来时不写。 */
  sentIds?: Set<string>;
  limit: number;
  /** 这一段已经按现在的内容拍好了，不再改图名，免得要重拍。 */
  shot: boolean;
  work?: string;
  episode?: number;
  disabled: boolean;
  uploading?: string;
  uploadError?: string;
  onUpload: (files: FileList | null, sheet: boolean) => void;
  onChange: (card: VideoBoardCard) => void;
  onError: (message: string) => void;
}) {
  const [picking, setPicking] = useState<{
    swap?: VideoBoardReference;
    kind: AssetKind;
  }>();
  const [query, setQuery] = useState("");
  const router = useRouter();
  const images = card.references.filter(({ type }) => type === "image");
  const catalog = assetSetMemberCandidates(members).filter(
    ({ type }) => type === "image"
  );
  const unused = card.unusedAssets ?? [];
  const missing = warnings.filter(
    (item, index) =>
      item.cardId === card.id &&
      !unused.some((other) => assetNameKey(other) === assetNameKey(item)) &&
      warnings.findIndex(
        (other) =>
          other.cardId === item.cardId &&
          assetNameKey(other) === assetNameKey(item)
      ) === index &&
      !images.some(
        (ref) =>
          ref.kind &&
          assetNameKey({ kind: ref.kind, name: ref.name }) ===
            assetNameKey(item)
      )
  );
  const change = (next: () => VideoBoardCard) => {
    try {
      onChange(next());
      setPicking(undefined);
    } catch (error) {
      onError((error as Error).message);
    }
  };
  const sampled = new Set(
    card.muse?.media.flatMap(({ kind, role }) =>
      kind === "audio" && role ? [role] : []
    )
  );
  const order = (ref: VideoBoardReference) =>
    ref.kind ? KINDS.indexOf(ref.kind) : 3;
  const sent = sentIds ? images.filter(({ id }) => sentIds.has(id)).length : 0;
  const source = (name: string, kind?: AssetKind) =>
    assetsHref(
      work ? { work, episode } : { tab: "all", ...(kind && { kind }), q: name }
    );
  // 素材页的清单里没有它时先加进去，过去就能直接报价出图。
  const make = useMutation({
    mutationFn: async ({ kind, name }: { kind: AssetKind; name: string }) => {
      const target = { workspaceId: work!, episode: episode! };
      const { list } = await assetRequest<{
        list: {
          status: string;
          version: string;
          items: { kind: AssetKind; name: string; method: string }[];
        };
      }>(
        `/api/assets/episode-make?${new URLSearchParams({ workspaceId: target.workspaceId, episode: String(target.episode) })}`
      );
      if (
        list.status === "ready" &&
        !list.items.some(
          (item) =>
            assetNameKey(item) === assetNameKey({ kind, name }) &&
            item.method === "image"
        )
      )
        await assetRequest("/api/assets/episode-list", {
          ...target,
          version: list.version,
          action: "edit",
          choice: { kind, name, method: "image" },
        });
    },
    onSuccess: () => router.push(assetsHref({ work, episode })),
    onError: (error) => onError(error.message),
  });
  const found = catalog.filter(
    (item) =>
      item.kind === picking?.kind &&
      item.mediaId !== picking?.swap?.mediaId &&
      item.name.toLowerCase().includes(query.trim().toLowerCase())
  );
  const uploads = (
    <div className="flex flex-wrap gap-2">
      {[false, true].map((sheet) => (
        <label
          key={String(sheet)}
          className={`${button} min-h-11 cursor-pointer has-disabled:opacity-50`}
        >
          {sheet ? "传人物四个角度的拼图" : "传一张自己的图"}
          <input
            type="file"
            className="sr-only"
            aria-label={sheet ? "上传四栏视频角色参考图" : "上传参考图片"}
            accept="image/png,image/jpeg,image/webp,image/avif"
            multiple
            disabled={disabled || !!uploading}
            onChange={(event) => {
              onUpload(event.target.files, sheet);
              event.target.value = "";
              setPicking(undefined);
            }}
          />
        </label>
      ))}
    </div>
  );
  return (
    <section
      id="clip-assets"
      aria-label="这一段用到的"
      className="border-border bg-card scroll-mt-20 space-y-3 rounded-xl border p-4"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (!disabled) onUpload(event.dataTransfer.files, false);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">这一段用到的</h2>
          <p className="text-muted-foreground text-xs">
            {!images.length
              ? "放上人物和场景的图，拍出来才前后一致。"
              : !sentIds
                ? "拍的时候模型会照着这些图来。"
                : limit === 1
                  ? "现在的视频模型只收一张图，当作开场画面。想让人物、场景都照着图来，在“怎么拍”里换支持多张图的模型。"
                  : `会发给模型 ${sent} 张，最多 ${limit} 张。`}
          </p>
        </div>
        <button
          type="button"
          className={`${button} min-h-11`}
          disabled={disabled}
          onClick={() => {
            setQuery("");
            setPicking({ kind: "character" });
          }}
        >
          加一样
        </button>
      </div>
      {(uploading || uploadError) && (
        <p
          role={uploadError ? "alert" : "status"}
          className={`text-sm ${uploadError ? "text-destructive" : ""}`}
        >
          {uploading ?? uploadError}
        </p>
      )}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(16rem,100%),1fr))] gap-3">
        {[...images]
          .sort((a, b) => order(a) - order(b))
          .map((ref) => {
            const looks = catalog.filter(
              (item) => ref.assetId && item.assetId === ref.assetId
            );
            const member = members.find(
              ({ assetId }) => assetId === ref.assetId
            );
            const voice = member && assetSetVoice(member);
            const own = ref.mediaId?.startsWith("upload:");
            const label = imageLabel(
              looks.find(({ mediaId }) => mediaId === ref.mediaId) ?? ref
            );
            return (
              <li
                key={ref.id}
                aria-label={ref.name}
                className="border-border bg-background flex min-w-0 gap-3 rounded-lg border p-2"
              >
                {ref.mediaId ? (
                  <VideoBoardImage
                    src={boardReferenceImageHref(projectId, ref.mediaId)}
                    alt={`${ref.name}的图`}
                    className="bg-muted h-28 w-20 shrink-0 rounded object-contain"
                  />
                ) : (
                  <span className="bg-muted text-muted-foreground grid h-28 w-20 shrink-0 place-items-center rounded text-xs">
                    还没选图
                  </span>
                )}
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  {own && (
                    <EditableName
                      name={ref.title ?? ref.name}
                      disabled={disabled || shot}
                      onSave={async (name) =>
                        onChange(renameClipAsset(card, ref.id, name))
                      }
                    />
                  )}
                  <p
                    className={
                      own
                        ? "text-muted-foreground text-xs"
                        : "font-medium break-words"
                    }
                  >
                    {!own && ref.name}
                    <span
                      className={`text-muted-foreground text-xs font-normal ${own ? "" : "ml-1"}`}
                    >
                      {own
                        ? "自己传的图"
                        : ref.kind && ASSET_KIND_NAMES[ref.kind]}
                    </span>
                  </p>
                  {looks.length > 1 ? (
                    <select
                      aria-label={`${ref.name}用哪个样子`}
                      className="border-border bg-card min-h-9 w-full min-w-0 rounded border px-1 text-xs"
                      disabled={disabled}
                      value={ref.mediaId ?? ""}
                      onChange={(event) => {
                        const next = looks.find(
                          ({ mediaId }) => mediaId === event.target.value
                        );
                        if (next)
                          change(() => swapClipAsset(card, ref.id, next));
                      }}
                    >
                      {!looks.some(
                        ({ mediaId }) => mediaId === ref.mediaId
                      ) && (
                        <option value={ref.mediaId ?? ""}>
                          {label}（旧图，请换）
                        </option>
                      )}
                      {looks.map((item) => (
                        <option key={item.mediaId} value={item.mediaId}>
                          {imageLabel(item)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    !own && (
                      <p className="text-muted-foreground text-xs">{label}</p>
                    )
                  )}
                  {ref.kind === "character" && (
                    <p className="text-muted-foreground text-xs">
                      {voice ? `声音：${voice.name}` : "还没配声音"}
                      {sampled.has(ref.name) && "，样本会发给模型"}
                    </p>
                  )}
                  {sentIds && (
                    <p
                      className={`text-xs ${sentIds.has(ref.id) ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}
                    >
                      {sentIds.has(ref.id)
                        ? card.startImageReferenceId === ref.id
                          ? "会发给模型，当开场画面"
                          : "会发给模型"
                        : limit === 1
                          ? "这次不会发，模型只收一张"
                          : "这次不会发，镜头里没勾选它"}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-x-3 text-xs">
                    <button
                      type="button"
                      className="min-h-9 underline disabled:opacity-50"
                      aria-label={`把${ref.name}换成别的`}
                      disabled={disabled}
                      onClick={() => {
                        setQuery("");
                        setPicking({
                          swap: ref,
                          kind: ref.kind ?? "character",
                        });
                      }}
                    >
                      换成别的
                    </button>
                    {ref.assetId && (
                      <Link
                        className="inline-flex min-h-9 items-center underline"
                        href={assetsHref({
                          assetId: ref.assetId,
                          ...(work ? { work, episode } : { tab: "all" }),
                        })}
                      >
                        {ref.kind === "character"
                          ? "加一身衣服、换声音"
                          : "加个样子"}
                      </Link>
                    )}
                    <button
                      type="button"
                      className="text-muted-foreground min-h-9 underline disabled:opacity-50"
                      aria-label={`这一段不用${ref.name}`}
                      disabled={disabled}
                      onClick={() =>
                        change(() => removeClipAsset(card, ref.id))
                      }
                    >
                      这段不用
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        {missing.map((item) => (
          <li
            key={`${item.kind}-${item.name}`}
            aria-label={`缺${item.name}`}
            className="min-w-0 space-y-2 rounded-lg border border-dashed border-amber-500/60 bg-amber-500/5 p-3 text-sm"
          >
            <p className="font-medium break-words">
              缺{ASSET_KIND_NAMES[item.kind]}“{item.name}”的图
            </p>
            <p className="text-muted-foreground text-xs">
              {catalog.some(
                (asset) =>
                  asset.kind &&
                  assetNameKey({ kind: asset.kind, name: asset.name }) ===
                    assetNameKey(item)
              )
                ? "素材库里有同名的，不确定是哪一个，请你选。"
                : !images.length
                  ? "至少放一张图才能拍。"
                  : "不补也能拍，只是模型会自己想样子，前后可能不一样。"}
            </p>
            <div className="flex flex-wrap gap-2">
              {work && episode ? (
                <button
                  type="button"
                  className={`${button} min-h-10`}
                  disabled={make.isPending}
                  onClick={() => make.mutate(item)}
                >
                  {make.isPending ? "正在打开…" : "去出图"}
                </button>
              ) : (
                <Link
                  className={`${button} inline-flex min-h-10 items-center`}
                  href={source(item.name, item.kind)}
                >
                  去出图
                </Link>
              )}
              <button
                type="button"
                className={`${button} min-h-10`}
                disabled={disabled}
                onClick={() => {
                  setQuery("");
                  setPicking({ kind: item.kind });
                }}
              >
                从已有的里选，或上传
              </button>
              <button
                type="button"
                className="text-muted-foreground min-h-10 px-1 text-xs underline disabled:opacity-50"
                aria-label={`这一段不用${item.name}`}
                disabled={disabled}
                onClick={() => change(() => markUnused(card, item, true))}
              >
                这段不用
              </button>
            </div>
          </li>
        ))}
      </ul>
      {unlisted && (
        <p className="text-sm">
          这一集要做哪些图还没整理。
          <Link className="underline" href={assetsHref({ work, episode })}>
            去素材页整理
          </Link>
          ，做好的图会自动放进对应的片段。
        </p>
      )}
      {!!unused.length && (
        <p className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs">
          这一段不用：
          {unused.map((item) => (
            <span key={assetNameKey(item)}>
              {item.name}{" "}
              <button
                type="button"
                className="min-h-9 underline disabled:opacity-50"
                aria-label={`这一段还是要用${item.name}`}
                disabled={disabled}
                onClick={() => change(() => markUnused(card, item, false))}
              >
                还是要用
              </button>
            </span>
          ))}
        </p>
      )}
      {images.some(({ kind }) => kind === "character") && (
        <details className="text-muted-foreground text-xs">
          <summary className="cursor-pointer py-1">
            人物有几身衣服时怎么选，声音怎么固定
          </summary>
          <p className="mt-1 leading-5">
            自动放进来的是主图或四个角度的拼图。剧情里换了衣服，就在上面选那一身，这一段都按它拍；别的段不变。
            模型自己发声时只能照描述来，要让同一个人每段声音一样，用右上角“更多”里的“声音样本”，或者到剪辑时再配音。
          </p>
        </details>
      )}
      <Dialog
        open={!!picking}
        onOpenChange={(open) => !open && setPicking(undefined)}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {picking?.swap ? `把“${picking.swap.name}”换成` : "加一样"}
            </DialogTitle>
            <DialogDescription>
              这里只列已经选好图的素材。没有想要的，可以去素材页做，或者直接传一张。
            </DialogDescription>
          </DialogHeader>
          <div role="tablist" aria-label="种类" className="flex gap-1">
            {KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                role="tab"
                aria-selected={picking?.kind === kind}
                className="aria-selected:bg-primary/15 aria-selected:text-primary min-h-11 flex-1 rounded-lg text-sm"
                onClick={() => setPicking({ ...picking, kind })}
              >
                {ASSET_KIND_NAMES[kind]}
              </button>
            ))}
          </div>
          <input
            className={`${ASSET_INPUT} min-h-11`}
            aria-label="按名字找"
            placeholder="按名字找"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {found.length ? (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {found.slice(0, 60).map((item: VideoBoardReferenceCandidate) => {
                const held = images.some(
                  ({ mediaId }) => mediaId === item.mediaId
                );
                return (
                  <li key={item.mediaId}>
                    <button
                      type="button"
                      className="border-border hover:border-primary w-full rounded-lg border p-2 text-left text-sm disabled:opacity-50"
                      disabled={held}
                      aria-label={`用${imageLabel(item)}`}
                      onClick={() =>
                        change(() =>
                          picking?.swap
                            ? swapClipAsset(card, picking.swap.id, item)
                            : addClipAsset(card, item)
                        )
                      }
                    >
                      <VideoBoardImage
                        loading="lazy"
                        src={boardReferenceImageHref(projectId, item.mediaId!)}
                        alt=""
                        className="bg-muted aspect-square w-full rounded object-contain"
                      />
                      <span className="mt-1 block break-words">
                        {imageLabel(item)}
                      </span>
                      <span className="text-muted-foreground block text-xs">
                        {held && "已经在这一段里"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground py-6 text-center text-sm">
              没有选好图的{picking && ASSET_KIND_NAMES[picking.kind]}。
            </p>
          )}
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {!picking?.swap && uploads}
            <Link
              className={`${button} inline-flex min-h-11 items-center`}
              href={source(query, picking?.kind)}
            >
              去素材页做一张
            </Link>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
