"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ImageIcon, Loader2 } from "lucide-react";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import {
  approvedImage,
  baseVariant,
  candidateImages,
  itemState,
  itemStateLabel,
} from "@/lib/assets/episode-progress";
import { withLook } from "@/lib/assets/definition";
import type { AssetKind, AssetSnapshot } from "@/lib/assets/types";
import { ASSET_INPUT, assetRequest, assetUrl, textField } from "./asset-api";
import { AssetVoiceSettings } from "./AssetVoicePicker";
import { DrawButton } from "./DrawButton";
import { ImageName } from "./ImageName";

const MAKE = "/api/assets/episode-make";
const MAX_FILE = 20 * 1024 * 1024;

/** 一样素材：看图、挑图、重画、传图、改样子、换声音都在卡上。 */
export function AssetCard({
  id,
  kind,
  name,
  why,
  asset,
  href,
  busy = false,
  onRedraw,
  onRemove,
  onChanged,
}: {
  /** 页内定位用。 */
  id?: string;
  kind: AssetKind;
  name: string;
  /** 这一集为什么要用它，或者用在哪几场。 */
  why?: string;
  asset?: AssetSnapshot;
  /** 打开单独一页，做造型、更多视角，看历史。 */
  href?: string;
  busy?: boolean;
  onRedraw?: () => void;
  onRemove?: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const client = useQueryClient();
  const [index, setIndex] = useState<number>();
  const [open, setOpen] = useState<"look" | "voice">();
  const state = itemState(asset);
  const images = candidateImages(asset);
  const chosen = approvedImage(asset);
  // 平时看在用的那张；刚画完一张新的，先给作者看新的。
  const [last, setLast] = useState(state);
  if (last !== state) {
    setLast(state);
    if (last === "drawing") setIndex(0);
  }
  const shown =
    (index === undefined ? undefined : images[index]) ??
    images.find(({ id }) => id === chosen?.id) ??
    images[0];
  const failure = asset?.plans.find(
    ({ status }) => status === "FAILED" || status === "NEEDS_REVIEW"
  );
  const settle = async () => {
    await Promise.all([
      onChanged(),
      client.invalidateQueries({ queryKey: ["assets"] }),
      client.invalidateQueries({ queryKey: ["asset", asset?.id] }),
    ]);
  };
  const adopt = useMutation({
    mutationFn: (mediaId: string) =>
      assetRequest(MAKE, { action: "adopt", assetId: asset!.id, mediaId }),
    onSettled: settle,
  });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (!/^image\/(?:png|jpeg|webp)$/u.test(file.type))
        throw new Error("请传 PNG、JPG 或 WebP 图片。");
      if (file.size > MAX_FILE) throw new Error("图片要小于 20 MB。");
      const form = new FormData();
      form.set("file", file);
      form.set("variantId", baseVariant(asset)!.id);
      form.set("expectedVersion", String(asset!.version));
      form.set("operationId", crypto.randomUUID());
      const { id: mediaId } = await assetRequest<{ id: string }>(
        `${assetUrl(asset!.id)}/media`,
        form
      );
      // 自己传的就是要用的，不用再点一次。
      await assetRequest(MAKE, {
        action: "adopt",
        assetId: asset!.id,
        mediaId,
      });
    },
    onSuccess: () => setIndex(undefined),
    onSettled: settle,
  });
  const error = adopt.error ?? upload.error;
  const waiting = busy || adopt.isPending || upload.isPending;
  const isChosen = !!chosen && shown?.id === chosen.id;
  // 已经选好一张时，翻到别的图要说清楚用的不是它。
  const other = state === "ready" && !isChosen;
  return (
    <article
      id={id}
      tabIndex={-1}
      aria-label={name}
      className={`bg-card min-w-0 scroll-mt-24 overflow-hidden rounded-xl border ${open ? "" : "max-sm:grid max-sm:grid-cols-[8.5rem_minmax(0,1fr)]"} ${state === "pick" ? "border-primary/60" : "border-border"}`}
    >
      <div
        className={`bg-secondary relative grid place-items-center overflow-hidden sm:aspect-[4/3] ${open ? "aspect-[4/3]" : "min-h-36"}`}
      >
        {shown ? (
          <a
            href={shown.contentUrl}
            target="_blank"
            rel="noreferrer"
            className="size-full"
          >
            <img
              src={shown.contentUrl}
              alt={`${name}的图，点开看大图`}
              className="size-full object-contain"
            />
          </a>
        ) : state === "drawing" ? (
          <Loader2 className="text-muted-foreground animate-spin" size={26} />
        ) : (
          <ImageIcon className="text-muted-foreground" size={26} />
        )}
        <span
          className={`absolute top-2 left-2 rounded-md px-2 py-1 text-xs font-medium ${
            state === "ready" && !other
              ? "bg-emerald-600 text-white"
              : state === "pick"
                ? "bg-primary text-primary-foreground"
                : state === "failed" || state === "unknown"
                  ? "bg-destructive text-white"
                  : "bg-background/85 text-foreground"
          }`}
        >
          {other ? "这张没在用" : itemStateLabel[state]}
        </span>
        {images.length > 1 && (
          <button
            type="button"
            className="bg-background/85 absolute right-2 bottom-2 min-h-9 rounded-md px-3 text-xs"
            onClick={() =>
              setIndex(
                (images.findIndex(({ id }) => id === shown?.id) + 1) %
                  images.length
              )
            }
          >
            <span className="max-sm:hidden">
              第 {images.findIndex(({ id }) => id === shown?.id) + 1} 张，共{" "}
              {images.length} 张 ·{" "}
            </span>
            换一张看
          </button>
        )}
      </div>
      <div className="min-w-0 space-y-3 p-3 sm:p-4">
        <div>
          <h3 className="font-semibold break-words">{name}</h3>
          {why && (
            <p className="text-muted-foreground mt-0.5 line-clamp-2 text-xs">
              {why}
            </p>
          )}
        </div>
        {asset && shown && (
          <ImageName
            asset={asset}
            look={baseVariant(asset)!}
            image={shown}
            onChanged={settle}
          />
        )}
        {asset && (
          <p className="line-clamp-4 text-sm break-words">
            {textField(asset.revision.definition.description)}
          </p>
        )}
        {kind === "character" && asset && (
          <p className="text-muted-foreground text-xs">
            声音：{asset.voice?.voiceName || "还没配"}
          </p>
        )}
        {state === "failed" && failure && (
          <p role="alert" className="text-destructive text-xs">
            {failure.error ||
              failure.jobs.find((job) => job.error)?.error ||
              "这次没画出来。"}
            可以再画一次，没画成的不收积分。
          </p>
        )}
        {state === "unknown" && href && (
          <p role="alert" className="text-destructive text-xs">
            图片服务没有回话，可能已经扣过积分。
            <Link className="underline" href={`${href}&action=generate`}>
              去核对
            </Link>
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {shown && !isChosen && state !== "drawing" && (
            <button
              type="button"
              className={`${primary} min-h-10`}
              disabled={waiting}
              onClick={() => adopt.mutate(shown.id)}
            >
              {adopt.isPending ? "正在保存…" : "就用这张"}
            </button>
          )}
          {asset && !onRedraw && !["drawing", "unknown"].includes(state) && (
            <DrawButton
              assetId={asset.id}
              label={images.length ? "重画一张" : "出图，先报价"}
              disabled={waiting}
              onChanged={settle}
            />
          )}
          {onRedraw && !["drawing", "unknown"].includes(state) && (
            <button
              type="button"
              className={`${button} min-h-10`}
              disabled={waiting}
              onClick={onRedraw}
            >
              {images.length ? "重画一张" : "出图"}
            </button>
          )}
          {asset && state !== "drawing" && (
            <label
              className={`${button} inline-flex min-h-10 cursor-pointer items-center focus-within:ring-2 ${waiting ? "pointer-events-none opacity-50" : ""}`}
            >
              {upload.isPending ? "正在上传…" : "传自己的图"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                aria-label={`给${name}传自己的图`}
                disabled={waiting}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) upload.mutate(file);
                }}
              />
            </label>
          )}
        </div>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error.message}
          </p>
        )}
        {asset && (
          <div className="border-border text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 border-t pt-2 text-sm">
            <button
              type="button"
              className="hover:text-foreground min-h-9"
              aria-expanded={open === "look"}
              onClick={() => setOpen(open === "look" ? undefined : "look")}
            >
              改样子
            </button>
            {kind === "character" && (
              <button
                type="button"
                className="hover:text-foreground min-h-9"
                aria-expanded={open === "voice"}
                onClick={() => setOpen(open === "voice" ? undefined : "voice")}
              >
                换声音
              </button>
            )}
            {href && (
              <Link
                className="hover:text-foreground inline-flex min-h-9 items-center"
                href={href}
              >
                {kind === "character" ? "换装和更多" : "更多"}
              </Link>
            )}
          </div>
        )}
        {asset && open === "look" && (
          <LookForm
            key={asset.version}
            asset={asset}
            hasImage={!!images.length}
            onSaved={async () => {
              setOpen(undefined);
              await settle();
            }}
          />
        )}
        {asset && open === "voice" && (
          <AssetVoiceSettings
            asset={asset}
            disabled={waiting}
            onSaved={async () => void (await settle())}
          />
        )}
        {onRemove && state !== "drawing" && (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground min-h-9 text-xs underline underline-offset-4"
            disabled={waiting}
            onClick={onRemove}
          >
            这一集不用单独出图
          </button>
        )}
      </div>
    </article>
  );
}

function LookForm({
  asset,
  hasImage,
  onSaved,
}: {
  asset: AssetSnapshot;
  hasImage: boolean;
  onSaved: () => Promise<void>;
}) {
  const before = textField(asset.revision.definition.description);
  const [name, setName] = useState(asset.name);
  const [look, setLook] = useState(before);
  const [change, setChange] = useState("");
  const save = useMutation({
    mutationFn: () =>
      assetRequest<AssetSnapshot>(
        assetUrl(asset.id),
        {
          expectedVersion: asset.version,
          name: name.trim(),
          definition: withLook(asset.revision.definition, look.trim()),
          source: asset.revision.source,
        },
        "PATCH"
      ),
    onSuccess: onSaved,
  });
  const rewrite = useMutation({
    mutationFn: () =>
      assetRequest<{ description: string }>(MAKE, {
        action: "rewrite",
        assetId: asset.id,
        change: change.trim(),
      }),
    onSuccess: ({ description }) => {
      setLook(description);
      setChange("");
    },
  });
  const busy = save.isPending || rewrite.isPending;
  const error = save.error ?? rewrite.error;
  return (
    <div className="space-y-3 text-sm">
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          rewrite.mutate();
        }}
      >
        <label className="block space-y-1">
          <span>说一句怎么改，AI 帮你写</span>
          <input
            className={ASSET_INPUT}
            value={change}
            maxLength={1000}
            placeholder={
              asset.kind === "character"
                ? "比如：改成短发，穿灰色棉袄"
                : "比如：旧一点，边角有磨损"
            }
            disabled={busy}
            onChange={(event) => setChange(event.target.value)}
          />
        </label>
        <button
          type="submit"
          className={`${button} min-h-10`}
          disabled={busy || !change.trim()}
        >
          {rewrite.isPending ? "正在改写…" : "让 AI 改"}
        </button>
        {rewrite.isSuccess && look !== before && (
          <p role="status" className="text-primary text-xs">
            改好写在下面了，看一眼，点“保存”才算数。
          </p>
        )}
      </form>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <label className="block space-y-1">
          <span>名字</span>
          <input
            className={ASSET_INPUT}
            value={name}
            maxLength={120}
            required
            disabled={busy}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span>{asset.kind === "character" ? "长相和打扮" : "样子"}</span>
          <textarea
            className={`${ASSET_INPUT} min-h-32`}
            value={look}
            maxLength={16000}
            required
            disabled={busy}
            onChange={(event) => setLook(event.target.value)}
          />
        </label>
        {hasImage && (
          <p className="text-muted-foreground text-xs">
            改了样子，现在的图和换装就对不上了，要重新出。不满意可以在“
            {asset.kind === "character" ? "换装和更多" : "更多"}
            ”里用回以前的样子。
          </p>
        )}
        <button
          type="submit"
          className={`${primary} min-h-10`}
          disabled={
            busy ||
            !name.trim() ||
            !look.trim() ||
            (name === asset.name && look === before)
          }
        >
          {save.isPending ? "正在保存…" : "保存"}
        </button>
      </form>
      {error && (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      )}
    </div>
  );
}
