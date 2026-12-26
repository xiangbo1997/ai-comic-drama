"use client";
import { useState, useRef } from "react";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";
import type { VideoBoardCard } from "@/lib/video-board";
import {
  museLabels,
  type MuseBoard,
  type MuseMedia,
  maxMuseBytes,
} from "@/lib/video-board-muse";

export function MuseReferences({
  card,
  endpoint,
  images,
  disabled,
  onUpdate,
  onShare,
  onBusy,
}: {
  card: VideoBoardCard;
  endpoint: string;
  images: number;
  disabled: boolean;
  onUpdate: (muse: MuseBoard | undefined) => void;
  onShare: (ref: MuseMedia) => number;
  onBusy: (busy: boolean) => void;
}) {
  const [authorized, setAuthorized] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const settings = card.muse ?? { media: [] };
  const { media, mode, endImageId } = settings;
  const videos = media.filter((m) => m.kind === "video");
  const characters = [
    ...new Set(
      card.references.filter((r) => r.kind === "character").map((r) => r.name)
    ),
  ];
  function change(patch: Partial<MuseBoard>) {
    const next = { ...settings, ...patch };
    if (!next.media.some((r) => r.kind === "video")) delete next.mode;
    onUpdate(next.media.length || next.endImageId ? next : undefined);
    setNotice("");
    setError("");
  }
  async function upload() {
    if (!file || !authorized || uploading) return;
    setNotice("");
    setError("");
    if (file.size > maxMuseBytes) {
      setError("素材超过 40 MiB，请压缩后重试。");
      return;
    }
    if (images + media.length >= 10) {
      setError("已用满 10 个附件，请移除部分素材后重试。");
      return;
    }
    setUploading(true);
    onBusy(true);
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("use", "muse");
      body.set("authorized", "true");
      const response = await fetch(endpoint + "/media", {
        method: "POST",
        body,
        signal: AbortSignal.timeout(120000),
      });
      const data = await response.json();
      if (!response.ok || !data.media)
        throw new Error(data.error || "上传失败，请重试。");
      change({ media: [...media, data.media] });
      setNotice("已添加到本卡，请保存画板后核对提示词。");
      setFile(undefined);
      if (picker.current) picker.current.value = "";
    } catch (e) {
      setError(e instanceof Error ? e.message : "上传失败，请重试。");
    } finally {
      setUploading(false);
      onBusy(false);
    }
  }
  return (
    <details className="border-border rounded-lg border p-3">
      <summary className="cursor-pointer text-sm">
        Muse 声音、视频与首尾帧 · 已用 {images + media.length}/10 个附件
      </summary>
      <fieldset
        disabled={disabled || uploading}
        className="mt-3 min-w-0 space-y-3 text-sm"
      >
        <p className="text-muted-foreground text-xs leading-5">
          上传已获授权的声音样本、参考视频或文档。单件 ≤40 MiB，合计 ≤100
          MiB，视频 ≤120 秒。音色由模型参考，无法保证完全一致。
        </p>
        <input
          type="file"
          aria-label="选择 Muse 参考附件"
          ref={picker}
          className="block w-full min-w-0 text-xs"
          accept=".wav,.mp3,.m4a,.ogg,.flac,.opus,.aac,.mp4,.mov,.webm,.3gp,.pdf,.doc,.docx"
          onChange={(e) => {
            setFile(e.target.files?.[0]);
            setError("");
            setNotice("");
          }}
        />
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={authorized}
            onChange={(e) => setAuthorized(e.target.checked)}
          />
          我已获授权，可将所选素材交给 Muse 生成视频
        </label>
        <button
          type="button"
          className="rounded border px-3 py-2 disabled:opacity-60"
          disabled={!authorized || !file}
          onClick={upload}
        >
          {uploading ? "正在核对并上传附件…" : "上传并关联本卡"}
        </button>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {museLabels(media).map(({ ref, label }, i) => {
          const url = endpoint + "/media?id=" + encodeURIComponent(ref.id);
          return (
            <div key={ref.id} className="min-w-0 space-y-2 rounded border p-2">
              <p className="break-all">
                {label} · {ref.name}
              </p>
              {ref.kind === "audio" ? (
                <>
                  <audio
                    className="w-full"
                    controls
                    preload="none"
                    src={url}
                    aria-label={"试听 " + ref.name}
                  />
                  <label className="flex flex-wrap items-center gap-2">
                    参考声线
                    <input
                      className="bg-background min-w-0 rounded border p-2"
                      list={"cast-" + card.id}
                      maxLength={100}
                      placeholder="角色名（留空用于本段）"
                      value={ref.role ?? ""}
                      onChange={(e) =>
                        change({
                          media: media.map((m, j) =>
                            j === i
                              ? {
                                  ...m,
                                  role:
                                    e.target.value.replace(/[@＠]/gu, "") ||
                                    undefined,
                                }
                              : m
                          ),
                        })
                      }
                    />
                  </label>
                  {ref.role && characters.includes(ref.role) && (
                    <button
                      type="button"
                      className="rounded border px-2 py-1"
                      onClick={() => {
                        const count = onShare(ref);
                        setNotice(
                          "已关联 " +
                            count +
                            " 张同角色卡，保留已有声线及附件已满的卡片。请保存画板。"
                        );
                      }}
                    >
                      关联到其他已有「{ref.role}」的卡片
                    </button>
                  )}
                </>
              ) : ref.kind === "video" ? (
                <video
                  className="max-h-44 w-full"
                  controls
                  playsInline
                  preload="none"
                  src={url}
                  aria-label={"查看 " + ref.name}
                />
              ) : (
                <a className="underline" href={url} download={ref.name}>
                  下载文档
                </a>
              )}
              <button
                type="button"
                className="rounded border px-2 py-1"
                onClick={() =>
                  change({ media: media.filter((_, j) => j !== i) })
                }
              >
                移除 {label}
              </button>
            </div>
          );
        })}
        <datalist id={"cast-" + card.id}>
          {characters.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
        {videos.length > 0 && (
          <label className="block">
            视频用途
            <select
              className="bg-background mt-1 w-full rounded border p-2"
              value={mode ?? ""}
              onChange={(e) =>
                change({
                  mode: (e.target.value || undefined) as MuseBoard["mode"],
                })
              }
            >
              <option value="">动作与运镜参考</option>
              <option value="edit">编辑 @Video1</option>
              <option value="extend">从 @Video1 结尾续拍</option>
            </select>
          </label>
        )}
        <label className="block">
          结束画面引导
          <select
            className="bg-background mt-1 w-full rounded border p-2"
            value={endImageId ?? ""}
            onChange={(e) =>
              change({ endImageId: e.target.value || undefined })
            }
          >
            <option value="">不指定结束图</option>
            {card.references
              .filter(
                (r) =>
                  r.type === "image" &&
                  r.id !== card.startImageReferenceId &&
                  r.imageLayout !== CHARACTER_SHEET_INTENT
              )
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.alias}
                </option>
              ))}
          </select>
        </label>
        <p className="text-muted-foreground text-xs">
          在本卡设置中指定起画图，再选结束图。首尾帧用于构图引导，可能与原图有差异。编辑和续拍请先取消首尾帧与前卡衔接。
        </p>
      </fieldset>
    </details>
  );
}
