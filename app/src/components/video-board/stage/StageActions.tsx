"use client";

import { useEffect, useRef, useState } from "react";
import { assetRequest } from "@/components/assets/asset-api";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import { aspectOf, type DirectorStage } from "@/lib/director-stage";
import {
  STAGE_FRAME_PURPOSE,
  STAGE_IMAGE_PURPOSE,
  attachStageImage,
  type StageFrameQuote,
} from "@/lib/stage-media";
import type { VideoBoardCard, VideoBoardReference } from "@/lib/video-board";
import { museLabels } from "@/lib/video-board-muse";
import { readCredits } from "../studio-api";
import type { Figure, StageScene } from "./scene";
import {
  download,
  stageImage,
  stageVideo,
  uploadStageImage,
  uploadStageVideo,
} from "./stage-export";

export type StageChannel = {
  /** 现在选的视频模型是 Muse，能收参考视频。 */
  muse: boolean;
  /** 能指定起始画面。即梦不收。 */
  startFrame: boolean;
};

/** 把摆好的样子拿去用：存下来、当参考、画首帧、出白模视频。 */
export function StageActions({
  mode,
  card,
  number,
  stage,
  index,
  scene,
  endpoint,
  channel,
  onStart,
  onAttach,
  onBusy,
}: {
  mode: "stage" | "shoot";
  card: VideoBoardCard;
  number: number;
  stage: DirectorStage;
  index: number;
  scene?: StageScene;
  endpoint: string;
  channel: StageChannel;
  /** 开始画的那一刻先把摆位存好，后面接着改也不会被盖回来。 */
  onStart: () => void;
  /** 画好了，只把图或视频放进这一段。 */
  onAttach: (change: (card: VideoBoardCard) => VideoBoardCard) => void;
  /** 正在画首帧，这时关掉要先说一声。 */
  onBusy: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [progress, setProgress] = useState(0);
  const [figure, setFigure] = useState<Figure>("pillar");
  const [quote, setQuote] = useState<
    StageFrameQuote & { balance?: number; stage: DirectorStage; shot: number }
  >();
  const [made, setMade] = useState<{
    url: string;
    start: boolean;
    shot: number;
    /** 被换下来的那张，能换回去。 */
    last?: VideoBoardReference;
  }>();
  const operation = useRef("");
  const stopped = useRef(false);
  useEffect(
    () => () => {
      stopped.current = true;
    },
    []
  );
  const aspect = aspectOf(card.aspectRatio);
  const planned = !!card.generationPlan;
  const label = `第 ${number} 段第 ${index + 1} 镜`;
  const current =
    quote && quote.stage === stage && quote.shot === index ? quote : undefined;
  async function run(name: string, work: () => Promise<void>) {
    setBusy(name);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "没有成功，请再试一次。"
      );
    } finally {
      setBusy("");
    }
  }
  const saveImage = () =>
    run("image", async () => {
      download(
        await stageImage(scene!, stage, index, aspect),
        `${label}白模图.png`
      );
    });
  const sendImage = () =>
    run("attach", async () => {
      onStart();
      const image = await stageImage(scene!, stage, index, aspect);
      const { reference } = await uploadStageImage(
        endpoint,
        image,
        `${label}白模`
      );
      const { kind: _kind, ...plain } = reference;
      onAttach((now) =>
        attachStageImage(
          now,
          { ...plain, purpose: STAGE_IMAGE_PURPOSE },
          { start: false, shot: index }
        )
      );
      setNotice(
        "放进这一段了，拍的时候会一起发给模型。不想用就在“这一段用到的”里去掉。"
      );
    });
  const opening = index === 0 && channel.startFrame;
  // 画好后会换掉哪一张：开场画面只有一张，同一镜的首帧也只留一张。
  const replaced = card.references.find(
    ({ id, purpose }) =>
      purpose === `${STAGE_FRAME_PURPOSE}，第 ${index + 1} 镜首帧` ||
      (opening && id === card.startImageReferenceId)
  );
  const askPrice = () =>
    run("quote", async () => {
      const [price, credits] = await Promise.all([
        assetRequest<StageFrameQuote>(endpoint + "/stage-frame", {
          action: "quote",
          card,
          stage,
          shot: index,
        }),
        readCredits().catch(() => ({ credits: undefined })),
      ]);
      operation.current = crypto.randomUUID();
      setMade(undefined);
      setQuote({ ...price, balance: credits.credits, stage, shot: index });
    });
  const draw = () =>
    run("frame", async () => {
      onBusy(true);
      onStart();
      const image = await stageImage(scene!, stage, index, aspect);
      const guide = await uploadStageImage(endpoint, image, `${label}白模`);
      const { reference } = await assetRequest<{
        reference: VideoBoardReference;
      }>(endpoint + "/stage-frame", {
        action: "create",
        card,
        stage,
        shot: index,
        operationId: operation.current,
        guideId: guide.reference.mediaId!.slice("upload:".length),
        expectedCost: current!.cost,
        hash: current!.hash,
      });
      onAttach((now) =>
        attachStageImage(now, reference, { start: opening, shot: index })
      );
      setQuote(undefined);
      setMade({
        url: `${endpoint}/media?id=${encodeURIComponent(reference.mediaId!.slice("upload:".length))}`,
        start: opening,
        shot: index,
        last: replaced,
      });
    }).finally(() => onBusy(false));
  const video = (send: boolean) =>
    run(send ? "send" : "video", async () => {
      if (send) onStart();
      stopped.current = false;
      setProgress(0);
      const frames = await stageVideo(
        scene!,
        card,
        stage,
        aspect,
        figure,
        setProgress,
        () => stopped.current
      );
      if (!frames) return;
      const { media } = await uploadStageVideo(endpoint, frames);
      if (!send) {
        download(
          `${endpoint}/media?id=${encodeURIComponent(media.id)}`,
          `第 ${number} 段白模预演.mp4`
        );
        setNotice("存好了。");
        return;
      }
      onAttach((now) => ({
        ...now,
        muse: {
          ...now.muse,
          media: [
            ...(now.muse?.media ?? []).filter(
              ({ name }) => name !== media.name
            ),
            media,
          ],
        },
      }));
      setNotice(
        "放进这一段了，拍的时候会一起发给 Muse。不想用就在“怎么拍”里移除。"
      );
    });
  const attached = museLabels(card.muse?.media ?? []).find(({ ref }) =>
    ref.name.includes("白模预演")
  );
  const frameStop =
    planned && index > 0
      ? "按分镜排好的片段，只用第一镜的首帧。"
      : !scene
        ? "这台设备打不开 3D，画不了白模图。"
        : undefined;
  const videoStop = !scene ? "这台设备打不开 3D，出不了白模视频。" : undefined;
  const sendStop = !channel.muse
    ? "现在选的视频模型不收参考视频，只有 Muse 能用。可以先存下来。"
    : card.generationPlan?.shootingUnit && !card.startImageReferenceId
      ? "先在站位导演台生成真实首帧，再附上白模视频。不然 Muse 不知道人长什么样。"
      : card.startImageReferenceId && card.muse?.mode
        ? "这一段设了编辑或续拍，不能再附白模视频。"
        : undefined;
  return (
    <div className="space-y-2 text-sm">
      {mode === "stage" ? (
        <>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primary}
              disabled={!!busy || !!frameStop}
              onClick={() => void askPrice()}
            >
              {busy === "quote" ? "正在算价钱…" : "生成真实首帧，先报价"}
            </button>
            <button
              type="button"
              className={button}
              disabled={!!busy || !scene}
              onClick={() => void saveImage()}
            >
              {busy === "image" ? "正在画…" : "存白模图"}
            </button>
            {!planned && (
              <button
                type="button"
                className={button}
                disabled={!!busy || !scene}
                onClick={() => void sendImage()}
              >
                {busy === "attach" ? "正在放进去…" : "把这张图发给视频模型参考"}
              </button>
            )}
          </div>
          <p className="text-muted-foreground text-xs leading-5">
            {frameStop ??
              "首帧会照白模的位置和角度，换上真实的人和场景。白模图不花积分。"}
          </p>
          {current && (
            <div className="border-primary/40 space-y-2 rounded-lg border p-3">
              <p>
                画这一张要 <b>{current.cost} 积分</b>
                {current.balance !== undefined && `，你有 ${current.balance}`}
                。画成了才扣。
              </p>
              <p className="text-muted-foreground text-xs leading-5">
                {current.used.length
                  ? `会照着 ${current.used.join("、")} 的图画。`
                  : "这一镜里的人还没有素材图，只能按文字画，长相会不稳。"}
                {current.skipped.length > 0 &&
                  `图片模型一次收不了那么多图，${current.skipped.join("、")} 只写进文字。`}
              </p>
              <p className="text-muted-foreground text-xs leading-5">
                画好后
                {opening
                  ? "会设成这一段的开场画面"
                  : `只当第 ${index + 1} 镜的参考图，不当开场画面`}
                {replaced && "，换掉现在这张，不满意还能换回来"}。
                {opening &&
                  card.predecessorCardId &&
                  "这一段原来接着上一段的最后画面拍，会改成用这张开头。"}
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={primary}
                  disabled={
                    !!busy ||
                    (current.balance !== undefined &&
                      current.balance < current.cost)
                  }
                  onClick={() => void draw()}
                >
                  {busy === "frame"
                    ? "正在画，大约一分钟…"
                    : current.balance !== undefined &&
                        current.balance < current.cost
                      ? "积分不够"
                      : `同意，花 ${current.cost} 积分`}
                </button>
                <button
                  type="button"
                  className={button}
                  disabled={!!busy}
                  onClick={() => setQuote(undefined)}
                >
                  先不画
                </button>
              </div>
            </div>
          )}
          {made && (
            <div className="border-border flex items-center gap-3 rounded-lg border p-3">
              <img
                src={made.url}
                alt="刚画好的首帧"
                className="max-h-40 rounded"
              />
              <div>
                画好了，已经
                {made.start ? "设成这一段的开场画面" : "放进这一段当参考图"}。
                不满意可以挪一挪再画，再画要重新报价。
                {made.last && (
                  <button
                    type="button"
                    className="mt-1 block min-h-9 underline"
                    onClick={() => {
                      const { last, start, shot } = made;
                      onAttach((now) =>
                        attachStageImage(now, last!, { start, shot })
                      );
                      setMade(undefined);
                      setNotice("换回原来那张了。");
                    }}
                  >
                    换回原来那张
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={primary}
              disabled={!!busy || !!videoStop || !!sendStop}
              onClick={() => void video(true)}
            >
              {busy === "send"
                ? `正在画 ${Math.round(progress * 100)}%`
                : attached
                  ? "换成现在这版让 Muse 照着拍"
                  : "让 Muse 照着这样拍"}
            </button>
            <button
              type="button"
              className={button}
              disabled={!!busy || !!videoStop}
              onClick={() => void video(false)}
            >
              {busy === "video"
                ? `正在画 ${Math.round(progress * 100)}%`
                : "存白模视频"}
            </button>
            {(busy === "send" || busy === "video") && (
              <button
                type="button"
                className={button}
                onClick={() => {
                  stopped.current = true;
                }}
              >
                停下
              </button>
            )}
            <label className="flex items-center gap-1.5 text-xs">
              视频里的人画成
              <select
                className="border-border bg-background min-h-9 rounded-md border px-2"
                value={figure}
                disabled={!!busy}
                onChange={(event) => setFigure(event.target.value as Figure)}
              >
                <option value="pillar">圆柱，给模型看</option>
                <option value="person">假人，给人看</option>
              </select>
            </label>
          </div>
          <p className="text-muted-foreground text-xs leading-5">
            {videoStop ??
              sendStop ??
              "不花积分。画成圆柱，是怕模型把假人照着拍进成片。模型会参考走位和运镜，不保证完全一样。"}
          </p>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
