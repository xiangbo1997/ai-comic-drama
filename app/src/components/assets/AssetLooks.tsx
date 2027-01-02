"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ImageIcon, Loader2 } from "lucide-react";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import {
  approvedImage,
  approvedIn,
  itemStateLabel,
  lookIsStale,
  variantImages,
  variantState,
} from "@/lib/assets/episode-progress";
import { LOOK_CHOICES, type LookKind } from "@/lib/assets/looks";
import type { AssetSnapshot, AssetVariantSnapshot } from "@/lib/assets/types";
import { ASSET_INPUT, assetRequest, textField } from "./asset-api";
import { DrawButton } from "./DrawButton";
import { ImageName } from "./ImageName";

const MAKE = "/api/assets/episode-make";
const TITLES = {
  character: [
    "换装和别的角度",
    "衣服变了、要拍侧面或背影时，在主图基础上再做一份，脸不会变。",
  ],
  location: [
    "别的时间和机位",
    "同一个地方拍夜戏或换个方向拍时，在主图基础上再做一份，布局不会变。",
  ],
  prop: [
    "别的样子",
    "打碎、打开、拿在手里时，在主图基础上再做一份，认得出是同一件。",
  ],
} as const;

/** 主图之外的样子：一句话加一份，报价出图，挑一张。 */
export function AssetLooks({
  asset,
  onChanged,
}: {
  asset: AssetSnapshot;
  onChanged: () => Promise<unknown>;
}) {
  const choices = LOOK_CHOICES[asset.kind];
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string>();
  const [kind, setKind] = useState<LookKind>(choices[0].value);
  const [text, setText] = useState("");
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const main = approvedImage(asset);
  const choice = choices.find(({ value }) => value === kind)!;
  const add = useMutation({
    mutationFn: () =>
      assetRequest<{ createdVariantId: string }>(MAKE, {
        action: "add-look",
        assetId: asset.id,
        kind,
        text: text.trim(),
        operationId,
      }),
    onSuccess: async ({ createdVariantId }) => {
      setAdded(createdVariantId);
      setText("");
      setAdding(false);
      setOperationId(crypto.randomUUID());
      await onChanged();
    },
  });
  const looks = asset.revision.variants.filter(({ role }) => role !== "base");
  // 新加的排在最前面，加完马上看得到。
  const fresh = looks
    .filter((look) => !lookIsStale(asset, look))
    .sort((a, b) => Number(b.id === added) - Number(a.id === added));
  const stale = looks.filter((look) => lookIsStale(asset, look));
  const [title, hint] = TITLES[asset.kind];
  return (
    <section aria-label={title} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{title}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{hint}</p>
        </div>
        {main && !adding && (
          <button
            type="button"
            className={`${button} min-h-11`}
            onClick={() => setAdding(true)}
          >
            加一份
          </button>
        )}
      </div>
      {!main && (
        <p className="border-border text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">
          先在主图上点“就用这张”，再来加别的样子。
        </p>
      )}
      {adding && main && (
        <form
          className="border-border bg-card space-y-3 rounded-xl border p-4 text-sm"
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate();
          }}
        >
          <fieldset className="flex flex-wrap gap-2" disabled={add.isPending}>
            <legend className="sr-only">做哪一种</legend>
            {choices.map(({ value, label }) => (
              <label
                key={value}
                className="border-border has-checked:border-primary has-checked:bg-primary/10 flex min-h-11 cursor-pointer items-center rounded-lg border px-4 focus-within:ring-2"
              >
                <input
                  type="radio"
                  name="look"
                  className="sr-only"
                  checked={kind === value}
                  onChange={() => setKind(value)}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <p className="text-muted-foreground text-xs">{choice.hint}。</p>
          {!choice.ready && (
            <label className="block space-y-1">
              <span>一句话说清楚</span>
              <input
                className={`${ASSET_INPUT} min-h-11`}
                value={text}
                maxLength={300}
                placeholder={`比如：${choice.example}`}
                disabled={add.isPending}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
          )}
          {add.error && (
            <p role="alert" className="text-destructive">
              {add.error.message}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={`${button} min-h-11`}
              disabled={add.isPending}
              onClick={() => setAdding(false)}
            >
              取消
            </button>
            <button
              type="submit"
              className={`${primary} min-h-11`}
              disabled={add.isPending || (!choice.ready && !text.trim())}
            >
              {add.isPending ? "正在加…" : "加好，看报价"}
            </button>
          </div>
        </form>
      )}
      {!!fresh.length && (
        <div className="grid gap-4 sm:grid-cols-2">
          {fresh.map((look) => (
            <Look
              auto={look.id === added}
              key={look.id}
              asset={asset}
              look={look}
              onChanged={onChanged}
            />
          ))}
        </div>
      )}
      {!!stale.length && (
        <details className="text-sm">
          <summary className="text-muted-foreground cursor-pointer">
            照以前的主图做的，{stale.length} 份
          </summary>
          <p className="text-muted-foreground mt-2 text-xs">
            主图换过了，这些样子对不上现在的主图，不再用来拍视频。需要的话重新加一份。
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {stale.map((look) => {
              const image = approvedIn(look) ?? variantImages(look)[0];
              return (
                <figure key={look.id} className="w-28 space-y-1 text-xs">
                  {image && (
                    <a href={image.contentUrl} target="_blank" rel="noreferrer">
                      <img
                        src={image.contentUrl}
                        alt={look.name}
                        className="bg-secondary aspect-square w-full rounded-lg object-contain"
                      />
                    </a>
                  )}
                  <figcaption className="break-words">{look.name}</figcaption>
                </figure>
              );
            })}
          </div>
        </details>
      )}
    </section>
  );
}

function Look({
  asset,
  look,
  auto,
  onChanged,
}: {
  asset: AssetSnapshot;
  look: AssetVariantSnapshot;
  auto: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const [index, setIndex] = useState<number>();
  const state = variantState(asset, look);
  const images = variantImages(look);
  const chosen = approvedIn(look);
  const [last, setLast] = useState(state);
  if (last !== state) {
    setLast(state);
    if (last === "drawing") setIndex(0);
  }
  const shown =
    (index === undefined ? undefined : images[index]) ?? chosen ?? images[0];
  const at = images.findIndex(({ id }) => id === shown?.id);
  const adopt = useMutation({
    mutationFn: (mediaId: string) =>
      assetRequest(MAKE, { action: "adopt", assetId: asset.id, mediaId }),
    onSettled: onChanged,
  });
  const detail = [
    look.axes.description,
    look.axes.view,
    look.axes.time,
    look.axes.camera,
    look.axes.state,
    look.axes.contact,
  ]
    .map(textField)
    .find(Boolean);
  const failure = asset.plans.find(
    ({ variantId, status }) => variantId === look.id && status === "FAILED"
  );
  return (
    <article
      aria-label={look.name}
      className={`bg-card min-w-0 self-start overflow-hidden rounded-xl border ${state === "pick" ? "border-primary/60" : "border-border"}`}
    >
      <div className="bg-secondary relative grid aspect-[4/3] place-items-center overflow-hidden">
        {shown ? (
          <a
            href={shown.contentUrl}
            target="_blank"
            rel="noreferrer"
            className="size-full"
          >
            <img
              src={shown.contentUrl}
              alt={`${look.name}的图，点开看大图`}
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
            state === "ready" && shown?.id === chosen?.id
              ? "bg-emerald-600 text-white"
              : state === "pick"
                ? "bg-primary text-primary-foreground"
                : "bg-background/85 text-foreground"
          }`}
        >
          {state === "ready" && shown?.id !== chosen?.id
            ? "这张没在用"
            : itemStateLabel[state]}
        </span>
        {images.length > 1 && (
          <button
            type="button"
            className="bg-background/85 absolute right-2 bottom-2 min-h-9 rounded-md px-3 text-xs"
            onClick={() => setIndex((at + 1) % images.length)}
          >
            第 {at + 1} 张，共 {images.length} 张 · 换一张看
          </button>
        )}
      </div>
      <div className="space-y-3 p-4">
        <div>
          {shown ? (
            <ImageName
              asset={asset}
              look={look}
              image={shown}
              onChanged={onChanged}
            />
          ) : (
            <h3 className="font-semibold break-words">{look.name}</h3>
          )}
          {detail && detail !== look.name && (
            <p className="text-muted-foreground mt-1 line-clamp-3 text-sm break-words">
              {detail}
            </p>
          )}
        </div>
        {state === "failed" && failure && (
          <p role="alert" className="text-destructive text-xs">
            {failure.error ||
              failure.jobs.find((job) => job.error)?.error ||
              "这次没画出来。"}
            可以再画一次，没画成的不收积分。
          </p>
        )}
        {state === "unknown" && (
          <p role="alert" className="text-destructive text-xs">
            图片服务没有回话，可能已经扣过积分。请在下面“更多设置”的出图记录里核对。
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {shown && shown.id !== chosen?.id && state !== "drawing" && (
            <button
              type="button"
              className={`${primary} min-h-10`}
              disabled={adopt.isPending}
              onClick={() => adopt.mutate(shown.id)}
            >
              {adopt.isPending ? "正在保存…" : "就用这张"}
            </button>
          )}
          {!["drawing", "unknown"].includes(state) && (
            <DrawButton
              assetId={asset.id}
              variantId={look.id}
              label={images.length ? "重画一张" : "出图，先报价"}
              disabled={adopt.isPending}
              derived
              auto={auto && state === "missing"}
              onChanged={onChanged}
            />
          )}
        </div>
        {adopt.error && (
          <p role="alert" className="text-destructive text-sm">
            {adopt.error.message}
          </p>
        )}
      </div>
    </article>
  );
}
