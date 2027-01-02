"use client";

import { useState, type ReactNode } from "react";
import { BgmDialog } from "@/app/(dashboard)/editor/[id]/components/BgmDialog";
import { StickerDialog } from "@/app/(dashboard)/editor/[id]/components/StickerDialog";
import { SubtitleStyleDialog } from "@/app/(dashboard)/editor/[id]/components/SubtitleStyleDialog";
import { TransitionDialog } from "@/app/(dashboard)/editor/[id]/components/TransitionDialog";
import { WatermarkDialog } from "@/app/(dashboard)/editor/[id]/components/WatermarkDialog";
import { AiDisclosurePanel } from "@/app/(dashboard)/editor/[id]/components/export-dialog/AiDisclosurePanel";
import { CoverPanel } from "@/app/(dashboard)/editor/[id]/components/export-dialog/CoverPanel";
import { FinishingPackagePanel } from "@/app/(dashboard)/editor/[id]/components/export-dialog/FinishingPackagePanel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import { resolveAiDisclosure } from "@/lib/ai-disclosure";
import { clipFrameUrl } from "@/lib/clip-frame";
import { DEFAULT_COLOR_GRADE, resolveLutPreset } from "@/lib/color-grade";
import { resolveTitleCardsEnabled } from "@/lib/title-cards";
import { videoEditTransitions, type VideoEditClip } from "@/lib/video-edit";
import { filmName } from "@/lib/video-workspaces";
import { DEFAULT_SUBTITLE_STYLE, type Transition } from "@/types/export-style";
import type { GenerationParams } from "@/types/project";
import type { FilmSettings } from "./edit-api";

export const STYLE_TOOLS = [
  ["subtitles", "字幕样式"],
  ["bgm", "配乐"],
  ["transitions", "转场"],
  ["cards", "片头片尾和调色"],
  ["cover", "封面"],
  ["disclosure", "AI 标识和编号"],
  ["watermark", "水印"],
  ["stickers", "贴图"],
] as const;
export type StyleTool = (typeof STYLE_TOOLS)[number][0];

/** 每一项现在是什么样，不点开也看得到。 */
function styleNow(
  settings: FilmSettings,
  clips: VideoEditClip[]
): Record<StyleTool, string> {
  const params = settings.generationParams ?? {};
  const subtitle = { ...DEFAULT_SUBTITLE_STYLE, ...params.subtitleStyle };
  const bgm = params.backgroundMusic;
  const auto = params.autoBgmSegments !== false;
  const moves = videoEditTransitions(clips).filter(
    ({ type }) => type !== "none"
  ).length;
  const cards = resolveTitleCardsEnabled(
    params.titleCards,
    !!settings.seriesId
  );
  const grade = params.colorGrade?.enabled
    ? resolveLutPreset(params.colorGrade.lutId)?.label
    : undefined;
  const numbered = [
    params.titleCards?.credentials?.licenseNo,
    params.titleCards?.credentials?.approvalNo,
    params.titleCards?.credentials?.programNo,
  ].filter(Boolean).length;
  return {
    subtitles: `${{ top: "在上面", middle: "在中间", bottom: "在下面" }[subtitle.position]}，${subtitle.fontSize} 号字${subtitle.bold ? "，加粗" : ""}`,
    bgm:
      bgm?.enabled && !bgm.url && auto
        ? "跟着剧情自动换，导出后才听得到"
        : bgm?.enabled && (bgm.url || bgm.trackId)
          ? `加好了，音量 ${Math.round(bgm.volume * 100)}%${bgm.ducking === false ? "" : "，有人说话时自动变轻"}`
          : "还没加",
    transitions:
      clips.length < 2
        ? "只有一段，用不到"
        : moves
          ? `${moves} 处有转场，其余直接切`
          : "都是直接切",
    cards: [
      cards.title ? "有片头" : "没有片头",
      cards.end ? "有片尾" : "没有片尾",
      grade ? `调成${grade}` : "没调色",
    ].join("，"),
    cover: settings.coverImageUrl ? "做好了" : "还没做",
    disclosure: `${params.aiDisclosure?.enabled === false ? "标识关掉了" : "自动加在画面上"}${numbered ? `，填了 ${numbered} 个编号` : ""}`,
    watermark: !params.watermark?.enabled
      ? "没加"
      : params.watermark.imageUrl
        ? "加好了"
        : "开着，还没选图片",
    stickers: params.stickers?.length ? `${params.stickers.length} 个` : "没加",
  };
}

/** 整集的声音和样子。都有默认，不设也能导出。 */
export function FilmStyle({
  projectId,
  title,
  aspectRatio,
  clips,
  current,
  settings,
  still,
  tool,
  onTool,
  fixedOpening,
  shots,
  onSave,
  onTransitions,
  onCover,
}: {
  projectId: string;
  title: string;
  aspectRatio: string;
  clips: VideoEditClip[];
  current?: VideoEditClip;
  settings: FilmSettings;
  /** 打开封面时播放器停在原片的第几毫秒。 */
  still: number;
  tool?: StyleTool;
  onTool: (tool?: StyleTool) => void;
  /** 完整成片的片头在导出前单独核对。 */
  fixedOpening?: boolean;
  /** 按镜头拍的作品记着每个镜头的情绪，才能跟着剧情自动换曲子。 */
  shots: boolean;
  onSave: (patch: Partial<GenerationParams>, label: string) => void;
  onTransitions: (transitions: Transition[]) => void;
  onCover: () => void;
}) {
  const params = settings.generationParams ?? {};
  const now = styleNow(settings, clips);
  const close = () => onTool(undefined);
  const scenes = clips.map((clip, index) => ({
    id: clip.sceneId,
    order: index + 1,
    description: clip.importedMedia?.name ?? "",
  }));
  return (
    <section
      aria-label="整集的声音和样子"
      className="border-border bg-card space-y-3 rounded-xl border p-4"
    >
      <h2 className="font-semibold">
        整集的声音和样子
        <span className="text-muted-foreground ml-2 text-xs font-normal">
          都有默认，不改也能导出
        </span>
      </h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {STYLE_TOOLS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="border-border hover:bg-accent min-h-14 rounded-lg border px-3 py-2 text-left text-sm disabled:opacity-60"
            disabled={key === "transitions" && clips.length < 2}
            onClick={() => onTool(key)}
          >
            {label}
            <span className="text-muted-foreground block text-xs">
              {now[key]}
            </span>
          </button>
        ))}
      </div>
      {tool === "subtitles" && (
        <SubtitleStyleDialog
          initialValue={params.subtitleStyle}
          aspectRatio={aspectRatio}
          previewImageUrl={current?.imageUrl ?? undefined}
          previewVideoUrl={
            current && `${current.videoUrl}#t=${current.startMs / 1_000 + 0.3}`
          }
          withFont
          onClose={close}
          onSave={(subtitleStyle) => onSave({ subtitleStyle }, "字幕样式")}
        />
      )}
      {tool === "bgm" && (
        <BgmDialog
          projectId={projectId}
          automatic={shots}
          initialValue={params.backgroundMusic}
          initialAutoSegments={params.autoBgmSegments}
          onClose={close}
          onSave={(backgroundMusic, autoBgmSegments) =>
            onSave({ backgroundMusic, autoBgmSegments }, "配乐")
          }
        />
      )}
      {tool === "transitions" && clips.length > 1 && (
        <TransitionDialog
          initialTransitions={videoEditTransitions(clips)}
          scenes={scenes}
          onClose={close}
          onSave={onTransitions}
        />
      )}
      {tool === "watermark" && (
        <WatermarkDialog
          initialValue={params.watermark}
          onClose={close}
          onSave={(watermark) => onSave({ watermark }, "水印")}
        />
      )}
      {tool === "stickers" && (
        <StickerDialog
          initialStickers={params.stickers}
          scenes={scenes}
          onClose={close}
          onSave={(stickers) => onSave({ stickers }, "贴图")}
        />
      )}
      {tool === "cards" && (
        <CardsDialog
          params={params}
          series={!!settings.seriesId}
          fixedOpening={fixedOpening}
          onClose={close}
          onSave={onSave}
        />
      )}
      {tool === "disclosure" && (
        <DisclosureDialog
          params={params}
          series={!!settings.seriesId}
          fixedOpening={fixedOpening}
          onClose={close}
          onSave={onSave}
        />
      )}
      {tool === "cover" && (
        <PanelDialog
          title="封面"
          hint="发到平台时用的竖屏封面，也会显示在作品列表里。不花积分。"
          onClose={close}
        >
          <CoverDialogBody
            projectId={projectId}
            title={title}
            clips={clips}
            current={current}
            still={still}
            coverImageUrl={settings.coverImageUrl}
            onDone={onCover}
          />
        </PanelDialog>
      )}
    </section>
  );
}

function PanelDialog({
  title,
  hint,
  children,
  onClose,
  onDone,
}: {
  title: string;
  hint: string;
  children: ReactNode;
  onClose: () => void;
  onDone?: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[88vh] max-w-lg flex-col gap-0 p-0">
        <DialogHeader className="border-border shrink-0 border-b px-5 py-4 text-left">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{hint}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {onDone && (
          <div className="border-border flex shrink-0 justify-end gap-2 border-t px-5 py-3">
            <button
              type="button"
              className={`${button} min-h-11`}
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="button"
              className={`${primary} min-h-11`}
              onClick={() => {
                onDone();
                onClose();
              }}
            >
              完成
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

type PanelProps = {
  params: GenerationParams;
  series: boolean;
  fixedOpening?: boolean;
  onClose: () => void;
  onSave: (patch: Partial<GenerationParams>, label: string) => void;
};

function CardsDialog({
  params,
  series,
  fixedOpening,
  onClose,
  onSave,
}: PanelProps) {
  const [cards, setCards] = useState(() =>
    resolveTitleCardsEnabled(params.titleCards, series)
  );
  const [grade, setGrade] = useState(params.colorGrade ?? DEFAULT_COLOR_GRADE);
  return (
    <PanelDialog
      title="片头片尾和调色"
      hint="片头写剧名和集数，片尾留个悬念引人看下一集。底图用第一段和最后一段的画面。"
      onClose={onClose}
      onDone={() =>
        onSave(
          {
            // 编号存在同一处，一起带上才不会丢。
            titleCards: {
              ...params.titleCards,
              ...(!fixedOpening && { title: cards.title }),
              end: cards.end,
            },
            colorGrade: grade,
          },
          "片头片尾和调色"
        )
      }
    >
      <FinishingPackagePanel
        fixedOpening={fixedOpening}
        titleCard={cards.title}
        endCard={cards.end}
        colorGrade={grade}
        onTitleCardsChange={(title, end) => setCards({ title, end })}
        onColorGradeChange={setGrade}
      />
    </PanelDialog>
  );
}

function DisclosureDialog({
  params,
  series,
  fixedOpening,
  onClose,
  onSave,
}: PanelProps) {
  const [disclosure, setDisclosure] = useState(() =>
    resolveAiDisclosure(params.aiDisclosure)
  );
  const [credentials, setCredentials] = useState(
    params.titleCards?.credentials ?? {}
  );
  return (
    <PanelDialog
      title="AI 标识和编号"
      hint="按规定，AI 做的短剧要在画面上写明。默认已经加好。"
      onClose={onClose}
      onDone={() =>
        onSave(
          {
            aiDisclosure: disclosure,
            ...(!fixedOpening && {
              titleCards: {
                ...resolveTitleCardsEnabled(params.titleCards, series),
                credentials,
              },
            }),
          },
          "AI 标识和编号"
        )
      }
    >
      <AiDisclosurePanel
        disclosure={disclosure}
        credentials={credentials}
        showCredentials={!fixedOpening}
        onDisclosureChange={setDisclosure}
        onCredentialsChange={setCredentials}
      />
    </PanelDialog>
  );
}

function CoverDialogBody({
  projectId,
  title,
  clips,
  current,
  still,
  coverImageUrl,
  onDone,
}: {
  projectId: string;
  title: string;
  clips: VideoEditClip[];
  current?: VideoEditClip;
  still: number;
  coverImageUrl?: string | null;
  onDone: () => void;
}) {
  const name = filmName(title);
  const [candidates] = useState(() => {
    const here = clipFrameUrl(current, still);
    return [
      ...(here ? [{ url: here, label: "播放器现在停住的画面" }] : []),
      ...clips.flatMap((clip, index) => [
        { url: clipFrameUrl(clip, "first")!, label: `第 ${index + 1} 段开头` },
        ...(clip.imageUrl
          ? [{ url: clip.imageUrl, label: `第 ${index + 1} 段的图` }]
          : []),
      ]),
    ];
  });
  return (
    <CoverPanel
      projectId={projectId}
      candidates={candidates}
      automatic="自动，用第一段的画面"
      defaultTitle={name.title}
      defaultSubtitle={name.episode ? `第 ${name.episode} 集` : ""}
      initialCoverUrl={coverImageUrl}
      onDone={onDone}
    />
  );
}
