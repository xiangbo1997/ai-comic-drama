"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import {
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Users,
  Star,
  Layers,
  AlertCircle,
  Video,
  Wand2,
  Sparkles,
} from "lucide-react";
import { ModelSelector } from "@/components/ai-models";
import type { Scene, ShotType, Emotion, Character } from "@/types";
import { SceneVersionStrip } from "./SceneVersionStrip";
import { suggestPrompts } from "@/lib/assist-client";
import { useToast } from "@/components/ui/toast";
import { SceneAssetPanel } from "@/components/assets/SceneAssetPanel";

const SHOT_TYPES: ShotType[] = ["特写", "近景", "中景", "全景", "远景"];
const EMOTIONS: Emotion[] = [
  "neutral",
  "happy",
  "sad",
  "angry",
  "surprised",
  "fear",
];
// 展示用中文标签；value 保持英文枚举（落库/管线消费不变）。
// 此前下拉直接渲染英文枚举，中文界面蹦 neutral/surprised（ux-editor P2-10）
const EMOTION_LABELS: Record<Emotion, string> = {
  neutral: "平静",
  happy: "开心",
  sad: "悲伤",
  angry: "愤怒",
  surprised: "惊讶",
  fear: "恐惧",
};

/** 走「本地草稿 + 防抖落库」的三个文本字段（各自独立防抖，互不打断） */
type TextField = "description" | "dialogue" | "narration";

interface SceneEditorProps {
  scene: Scene | undefined;
  /** 按当前有序列表计算的展示序号；DB order有0/1起差异，不用于展示。 */
  sceneNumber: number;
  /** 项目 ID（版本历史 hook 切换版本后失效 project 缓存） */
  projectId: string;
  /** 下一分镜（按 order 排序的后继）；null/undefined = 当前已是最后一镜 */
  nextScene?: Pick<Scene, "imageUrl"> | null;
  storyboardAssetSlot?: React.ReactNode;
  storyboardScript?: (props: {
    value: string;
    onChange: (value: string) => void;
  }) => React.ReactNode;
  videoControls?: React.ReactNode;
  productionLayout?: boolean;
  storyboardReferencesPending?: boolean;
  aspectRatio: string;
  /** 当前分镜播放速度（0.25–4，缺省 1），来自 generationParams.sceneEffects */
  sceneSpeed?: number;
  /** 变更播放速度回调（落库到 sceneEffects，导出端消费做变速） */
  onSceneSpeedChange?: (sceneId: string, speed: number) => void;
  /**
   * 将当前分镜速度批量应用到全部分镜（落库同 sceneEffects，覆盖各分镜已单独
   * 设置的速度）。缺省时不渲染「应用到全部」按钮。
   */
  onApplySpeedToAll?: (speed: number) => void;
  selectedImageConfig?: string;
  onImageConfigChange: (id: string | undefined) => void;
  onOpenMultiImageDialog: () => void;
  onUpdateScene: (sceneId: string, data: Partial<Scene>) => void;
  /** 生成分镜图：count 为多候选档位（1 / 2 / 4，缺省 1）批次 2 · 1.4A */
  onGenerateImage: (sceneId: string, scene: Scene, count?: 1 | 2 | 4) => void;
  /** 迭代生成：基于上一版整图 + 追加指令 note 重生成 */
  onIterateImage: (sceneId: string, scene: Scene, note: string) => void;
  isGeneratingImage: boolean;
  projectCharacters?: Array<{ character: Character }>;
  lastGenerationInfo?: { strategy?: string; attemptCount?: number };
  /** 当角色顺序变化时回调（第一个 = primary） */
  onCharacterRoleChange?: (sceneId: string, orderedIds: string[]) => void;
}

export function SceneEditor({
  scene,
  sceneNumber,
  projectId,
  nextScene,
  storyboardAssetSlot,
  storyboardScript,
  videoControls,
  productionLayout = false,
  storyboardReferencesPending = false,
  aspectRatio,
  sceneSpeed = 1,
  onSceneSpeedChange,
  onApplySpeedToAll,
  selectedImageConfig,
  onImageConfigChange,
  onOpenMultiImageDialog,
  onUpdateScene,
  onGenerateImage,
  onIterateImage,
  isGeneratingImage,
  projectCharacters = [],
  lastGenerationInfo,
  onCharacterRoleChange,
}: SceneEditorProps) {
  const toast = useToast();
  const [flickerCompare, setFlickerCompare] = useState(false);
  // 预览媒体 tab：图片 / 视频。该分镜有 videoUrl 时才显示"视频"tab。
  const [mediaTab, setMediaTab] = useState<"image" | "video">("image");
  // 迭代追加指令草稿（本地态，不落库；点「基于此图迭代」后清空）
  const [iterateNote, setIterateNote] = useState("");
  // 多候选抽卡档位（本地态，1 / 2 / 4，缺省 1）批次 2 · 1.4A
  const [imageCount, setImageCount] = useState<1 | 2 | 4>(1);
  const [hasAssetBinding, setHasAssetBinding] = useState(false);
  // 迭代提示词 AI 建议（批次 1 · 1.3）：基于分镜上下文给 2~3 条可点选短句
  const [iterateSuggesting, setIterateSuggesting] = useState(false);
  const [iterateSuggestions, setIterateSuggestions] = useState<string[]>([]);

  const handleSuggestIterate = async () => {
    if (!scene || iterateSuggesting) return;
    setIterateSuggesting(true);
    try {
      const { suggestions } = await suggestPrompts({
        context: "scene_iterate",
        scene: {
          description: scene.description ?? undefined,
          dialogue: scene.dialogue ?? undefined,
          emotion: scene.emotion ?? undefined,
          shotType: scene.shotType ?? undefined,
        },
        currentPrompt: iterateNote.trim() || undefined,
      });
      setIterateSuggestions(suggestions);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "提示词建议失败");
    } finally {
      setIterateSuggesting(false);
    }
  };

  // 点选建议：追加到迭代 note 末尾（顿号分隔），不覆盖
  const appendIterateSuggestion = (text: string) => {
    const cur = iterateNote.trim();
    setIterateNote(cur ? `${cur}、${text}` : text);
    setIterateSuggestions((prev) => prev.filter((s) => s !== text));
  };

  // 文本字段本地草稿 + 防抖落库：避免每次 keystroke 都 PATCH 数据库（高频写+竞态）。
  // 本地 state 保证输入即时响应，停止输入 400ms 后才提交。
  const [draft, setDraft] = useState({
    description: scene?.description ?? "",
    dialogue: scene?.dialogue ?? "",
    narration: scene?.narration ?? "",
  });
  const [draftSceneId, setDraftSceneId] = useState<string | undefined>(
    scene?.id
  );
  // 防抖计时器与待提交函数「按字段隔离」：三个文本框（描述/对白/旁白）此前共用
  // 单个 ref，先改 A 再在 400ms 内改 B 会 clearTimeout 掉 A 的提交，A 的改动只
  // 活在本地草稿里，切换分镜（下方按 scene.id 重置草稿）时被静默丢弃。
  const debounceRefs = useRef<Map<TextField, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  // 尚未落库的提交函数快照：卸载（如点返回项目列表）或切换分镜恰逢防抖窗口内时
  // flush 立即提交，避免最后一次编辑静默丢失（ux-editor P0-2）
  const pendingCommitsRef = useRef<Map<TextField, () => void>>(new Map());
  // 立即提交全部待落库字段（卸载 / 切换分镜前调用），提交后清空两张表。
  // fire 内部只调 onUpdateScene（父级 mutation），不触碰本组件 state，
  // 故在渲染期间调用也不会触发「渲染中更新自身」的告警。
  // 只读写两个 useRef（引用恒定），不闭包任何 props/state，故用空依赖 useCallback
  // 即可保持引用稳定且永不过期——原先额外用 flushRef 转发「最新的 flush」是多余的，
  // 且那次渲染期间写 ref 会被 react-hooks/refs 拦下，这里一并去掉。
  const flushPendingCommits = useCallback(() => {
    debounceRefs.current.forEach((timer) => clearTimeout(timer));
    debounceRefs.current.clear();
    const pending = Array.from(pendingCommitsRef.current.values());
    pendingCommitsRef.current.clear();
    pending.forEach((fire) => fire());
  }, []);
  // 卸载时（如点返回项目列表）立即提交尚未落库的编辑
  useEffect(() => () => flushPendingCommits(), [flushPendingCommits]);
  // 渲染期间按 scene.id 同步草稿（切换分镜时重置为新分镜内容）
  if (scene && scene.id !== draftSceneId) {
    // 重置草稿前先把上一镜未落库的编辑全部提交，否则草稿被覆盖即丢失。
    // 必须同步发生在这里：草稿一旦被下面几行重置，上一镜未落库的编辑就丢了，
    // 挪进 effect 会晚一帧（重置已发生）。fire 内部只调父级 onUpdateScene，
    // 不触碰本组件 state，故渲染期调用是安全的。
    // eslint-disable-next-line react-hooks/refs -- 保持切镜前同步 flush 的时机，改用 effect 会导致最后一次编辑丢失
    flushPendingCommits();
    setDraftSceneId(scene.id);
    setDraft({
      description: scene.description ?? "",
      dialogue: scene.dialogue ?? "",
      narration: scene.narration ?? "",
    });
    // 切换分镜时预览 tab 重置为图片（新分镜可能没视频）
    setMediaTab("image");
    // 切换分镜时清空迭代指令草稿，避免上一镜的指令残留
    setIterateNote("");
    setHasAssetBinding(false);
  }
  const commitField = (sceneId: string, field: TextField, value: string) => {
    setDraft((prev) => ({ ...prev, [field]: value }));
    const prevTimer = debounceRefs.current.get(field);
    if (prevTimer) clearTimeout(prevTimer);
    const fire = () => {
      debounceRefs.current.delete(field);
      pendingCommitsRef.current.delete(field);
      const payload =
        field === "description"
          ? { description: value }
          : { [field]: value || null };
      onUpdateScene(sceneId, payload as Partial<Scene>);
    };
    pendingCommitsRef.current.set(field, fire);
    debounceRefs.current.set(field, setTimeout(fire, 400));
  };

  if (!scene) {
    return (
      <div className="border-border flex min-h-0 w-full flex-col border-l md:w-[30%] md:min-w-[260px] lg:min-w-[320px]">
        <div className="border-border border-b p-4">
          <h2 className="font-semibold">预览 / 编辑</h2>
        </div>
        <div className="flex flex-1 items-center justify-center">
          <div className="text-muted-foreground text-center">
            <ImageIcon size={48} className="mx-auto mb-4 opacity-50" />
            <p>选择分镜进行编辑</p>
          </div>
        </div>
      </div>
    );
  }

  // 场景关联的角色（通过 selectedCharacterIds 或 selectedCharacter 匹配）
  const sceneCharacterIds = new Set([
    ...(scene.selectedCharacterIds || []),
    ...(scene.selectedCharacterId ? [scene.selectedCharacterId] : []),
  ]);
  const sceneCharacters =
    sceneCharacterIds.size > 0
      ? projectCharacters
          .map((pc) => pc.character)
          .filter((c) => sceneCharacterIds.has(c.id))
      : [];

  // 单张成本预估（批次 2 · 1.4A 成本预览用）：带参考图（场景有角色且有参考图）
  // 走 withRef=3，否则 normal=1。与服务端 IMAGE_COST 对齐，仅用于展示。
  const imageCost = sceneCharacters.some(
    (c) => (c.referenceImages?.length ?? 0) > 0
  )
    ? 3
    : 1;
  const imageProcessing = scene.imageStatus === "PROCESSING";
  const imageFailed = scene.imageStatus === "FAILED" && !scene.imageUrl;
  const imageAction = imageFailed
    ? "重试生成"
    : scene.imageUrl
      ? "重新生成"
      : "生成";
  const imageActionLabel = productionLayout
    ? imageProcessing || isGeneratingImage
      ? "正在生成首帧…"
      : `${imageAction}本镜首帧`
    : imageAction === "生成"
      ? "生成图片"
      : imageAction;
  const scriptInputClass = productionLayout
    ? "border-border bg-card min-h-10 w-full rounded-lg border px-3 py-2 text-sm"
    : "bg-card w-full rounded-lg px-3 py-2 text-sm";
  const scriptTextareaClass = productionLayout
    ? "border-border bg-card focus:ring-primary block w-full resize-y rounded-lg border p-3 text-sm leading-relaxed focus:ring-2 focus:outline-none"
    : "bg-card focus:ring-primary w-full resize-none rounded-lg px-3 py-2 text-sm focus:ring-2 focus:outline-none";

  const mediaPreview = (
    <>
      {/* 图片 / 视频 切换 tab —— 仅该分镜已生成视频时显示"视频"tab */}
      {!productionLayout && scene.videoUrl && (
        <div className="bg-secondary mb-2 flex w-fit rounded-lg p-0.5">
          <button
            type="button"
            onClick={() => setMediaTab("image")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs transition-colors ${
              mediaTab === "image"
                ? "bg-primary text-primary-foreground font-medium"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <ImageIcon size={13} /> 图片
          </button>
          <button
            type="button"
            onClick={() => setMediaTab("video")}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1 text-xs transition-colors ${
              mediaTab === "video"
                ? "bg-primary text-primary-foreground font-medium"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Video size={13} /> 视频
          </button>
        </div>
      )}

      {/* Preview */}
      <div
        className={`bg-card mb-4 flex items-center justify-center overflow-hidden rounded-xl ${
          // 9:16 用固定高度 + 按比例收窄居中；此前 max-h-80 截断高度但宽度仍占满，
          // 盒子实际变成 ~9:10，object-cover 会把竖图上下裁掉
          productionLayout
            ? "border-border bg-background min-h-24 border border-dashed p-3"
            : aspectRatio === "9:16"
              ? "mx-auto aspect-[9/16] h-80"
              : aspectRatio === "16:9"
                ? "aspect-video"
                : "aspect-square"
        }`}
      >
        {/* 视频 tab：内联播放该分镜视频（原生 controls，最省事） */}
        {!productionLayout && scene.videoUrl && mediaTab === "video" ? (
          <video
            key={scene.videoUrl}
            src={scene.videoUrl}
            controls
            playsInline
            // object-contain 与导出端 scale+pad 语义一致：比例≠画幅时不裁切
            className="h-full w-full bg-black object-contain"
          />
        ) : scene.imageStatus === "PROCESSING" ? (
          <div className="text-center">
            <Loader2
              size={32}
              className="text-muted-foreground mx-auto mb-2 animate-spin"
            />
            <p className="text-muted-foreground text-sm">
              {productionLayout ? "正在生成首帧…" : "生成中..."}
            </p>
          </div>
        ) : scene.imageStatus === "FAILED" && !scene.imageUrl ? (
          <div className="text-center">
            <AlertCircle size={32} className="text-destructive mx-auto mb-2" />
            <p className="text-destructive text-sm">
              {productionLayout
                ? "首帧生成失败，可重试"
                : "生成失败，点击下方重试"}
            </p>
          </div>
        ) : scene.imageUrl ? (
          <img
            src={scene.imageUrl}
            alt={productionLayout ? "本镜首帧" : ""}
            // object-contain 与导出端 scale+pad 语义一致：图片比例≠画幅时不裁切
            className={
              productionLayout
                ? "max-h-44 w-full object-contain"
                : "h-full w-full object-contain"
            }
          />
        ) : (
          <div className="text-center">
            <ImageIcon
              size={32}
              className="text-muted-foreground mx-auto mb-2"
            />
            <p className="text-muted-foreground text-sm">
              {productionLayout ? "本镜还没有首帧" : "点击生成图片"}
            </p>
          </div>
        )}
      </div>

      {/* 版本历史条：迭代生成的多版本缩略图，可对比 + 一键设为当前 */}
      <SceneVersionStrip
        sceneId={scene.id}
        projectId={projectId}
        currentImageUrl={scene.imageUrl}
        isBusy={scene.imageStatus === "PROCESSING" || isGeneratingImage}
      />
    </>
  );

  const assetPanel = (
    <SceneAssetPanel
      key={scene.id}
      sceneId={scene.id}
      projectId={projectId}
      sceneNumber={sceneNumber}
      aspectRatio={aspectRatio}
      showPlan={!!storyboardAssetSlot && !storyboardReferencesPending}
      onBoundChange={setHasAssetBinding}
    />
  );

  const speedControl = onSceneSpeedChange && (
    <div className="border-border bg-card/50 mb-4 rounded-lg border p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-muted-foreground text-xs">
          播放速度（导出生效）
        </span>
        <div className="flex shrink-0 items-center gap-2">
          {/* 应用到全部：把当前速度批量落库到所有分镜（覆盖各自单独速度） */}
          {onApplySpeedToAll && (
            <button
              type="button"
              onClick={() => onApplySpeedToAll(sceneSpeed)}
              className="bg-secondary hover:bg-secondary/80 flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-xs whitespace-nowrap transition"
              title="将当前速度应用到全部分镜（覆盖各分镜已单独设置的速度）"
            >
              <Layers size={12} />
              应用到全部
            </button>
          )}
          <span className="text-sm font-medium">{sceneSpeed.toFixed(2)}×</span>
        </div>
      </div>
      <div className="mb-2 flex gap-1">
        {[0.5, 1, 1.5, 2].map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => scene && onSceneSpeedChange(scene.id, v)}
            className={`flex-1 rounded-md py-1 text-xs transition-colors ${
              Math.abs(sceneSpeed - v) < 0.01
                ? "bg-primary text-primary-foreground font-medium"
                : "bg-secondary text-muted-foreground hover:text-foreground"
            }`}
          >
            {v}×
          </button>
        ))}
      </div>
      <input
        type="range"
        min={0.25}
        max={4}
        step={0.25}
        value={sceneSpeed}
        onChange={(e) =>
          scene && onSceneSpeedChange(scene.id, Number(e.target.value))
        }
        className="accent-primary w-full"
      />
      <p className="text-muted-foreground mt-1 text-[10px]">
        * 0.25–4× 逐分镜变速；&lt;1 放慢、&gt;1
        加快，导出时对该分镜画面与配音同步变速
      </p>
    </div>
  );

  const characters = sceneCharacters.length > 0 && (
    <div className="border-border bg-card/50 mb-4 rounded-lg border p-2">
      <div className="mb-1.5 flex items-center gap-1">
        <Users size={12} className="text-muted-foreground" />
        <span className="text-muted-foreground text-xs">场景角色</span>
        {sceneCharacters.length > 1 && (
          <span className="text-muted-foreground ml-auto text-[10px]">
            点击⭐设为主角
          </span>
        )}
      </div>
      <div className="flex gap-2 overflow-x-auto">
        {sceneCharacters.map((c, idx) => (
          <button
            key={c.id}
            type="button"
            onClick={() => {
              if (idx === 0 || sceneCharacters.length <= 1) return;
              const reordered = [
                c.id,
                ...sceneCharacters
                  .filter((sc) => sc.id !== c.id)
                  .map((sc) => sc.id),
              ];
              onCharacterRoleChange?.(scene.id, reordered);
            }}
            className="group relative flex-shrink-0 text-center"
          >
            <div className="relative">
              {c.referenceImages?.[0] ? (
                <img
                  src={c.referenceImages[0]}
                  alt={c.name}
                  className={`h-10 w-10 rounded-full border-2 object-cover ${idx === 0 ? "border-primary" : "border-border group-hover:border-muted-foreground"}`}
                />
              ) : (
                <div
                  className={`bg-secondary flex h-10 w-10 items-center justify-center rounded-full border-2 ${idx === 0 ? "border-primary" : "border-border"}`}
                >
                  <span className="text-xs">{c.name[0]}</span>
                </div>
              )}
              {idx === 0 && (
                <Star
                  size={10}
                  className="fill-primary text-primary absolute -top-1 -right-1"
                />
              )}
            </div>
            <span className="text-muted-foreground mt-0.5 block max-w-[48px] truncate text-[10px]">
              {c.name}
            </span>
            <span className="text-muted-foreground text-[9px]">
              {idx === 0 ? "主角" : "配角"}
            </span>
          </button>
        ))}
      </div>
    </div>
  );

  const frameComparison = scene.imageUrl &&
    sceneCharacters.length > 0 &&
    sceneCharacters[0]?.referenceImages?.[0] && (
      <div className="mb-4">
        <button
          type="button"
          onClick={() => setFlickerCompare((v) => !v)}
          className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs transition"
        >
          <Layers size={12} />
          {flickerCompare ? "隐藏对比" : "定妆照对比"}
        </button>
        {flickerCompare && (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div className="text-center">
              <img
                src={sceneCharacters[0].referenceImages[0]}
                alt="参考"
                className="border-border w-full rounded-lg border"
              />
              <span className="text-muted-foreground mt-1 block text-[10px]">
                定妆照
              </span>
            </div>
            <div className="text-center">
              <img
                src={scene.imageUrl}
                alt="生成"
                className="border-border w-full rounded-lg border"
              />
              <span className="text-muted-foreground mt-1 block text-[10px]">
                生成图
              </span>
            </div>
          </div>
        )}
      </div>
    );

  const generationInfo = lastGenerationInfo?.strategy && scene?.imageUrl && (
    <div className="text-muted-foreground mb-4 flex items-center gap-2 text-xs">
      <span
        className={`rounded px-1.5 py-0.5 ${
          lastGenerationInfo.strategy === "reference_edit"
            ? "bg-green-900/30 text-green-400"
            : "bg-card text-muted-foreground"
        }`}
      >
        {lastGenerationInfo.strategy === "reference_edit"
          ? "参考图编辑"
          : "仅提示词"}
      </span>
      {(lastGenerationInfo.attemptCount ?? 0) > 1 && (
        <span>重试 {(lastGenerationInfo.attemptCount ?? 1) - 1} 次</span>
      )}
    </div>
  );

  const description = (
    <div>
      <label
        className={`block text-sm ${productionLayout ? "mb-2 font-medium" : "text-muted-foreground mb-1"}`}
      >
        画面描述
      </label>
      {storyboardScript ? (
        // eslint-disable-next-line react-hooks/refs -- 此渲染函数将回调交给文本框事件，渲染时不读写防抖计时器。
        storyboardScript({
          value: draft.description,
          onChange: (value) => commitField(scene.id, "description", value),
        })
      ) : (
        <textarea
          aria-label="画面描述"
          value={draft.description}
          onChange={(e) => commitField(scene.id, "description", e.target.value)}
          rows={productionLayout ? 10 : 3}
          className={scriptTextareaClass}
        />
      )}
    </div>
  );

  const shotType = (
    <div>
      <label className="text-muted-foreground mb-1 block text-sm">景别</label>
      <select
        aria-label="景别"
        value={scene.shotType || "中景"}
        onChange={(e) => onUpdateScene(scene.id, { shotType: e.target.value })}
        className={scriptInputClass}
      >
        {SHOT_TYPES.map((type) => (
          <option key={type} value={type}>
            {type}
          </option>
        ))}
      </select>
    </div>
  );

  const scriptDetails = (
    <>
      <div>
        <label className="text-muted-foreground mb-1 block text-sm">对话</label>
        <textarea
          aria-label="对话"
          value={draft.dialogue}
          onChange={(e) => commitField(scene.id, "dialogue", e.target.value)}
          rows={2}
          placeholder="角色对话内容..."
          className={scriptTextareaClass}
        />
      </div>

      <div>
        <label className="text-muted-foreground mb-1 block text-sm">旁白</label>
        <textarea
          aria-label="旁白"
          value={draft.narration}
          onChange={(e) => commitField(scene.id, "narration", e.target.value)}
          rows={2}
          placeholder="旁白内容..."
          className={scriptTextareaClass}
        />
      </div>

      <div className={productionLayout ? "flex flex-wrap gap-4" : "flex gap-4"}>
        <div className="flex-1">
          <label className="text-muted-foreground mb-1 block text-sm">
            情感
          </label>
          <select
            aria-label="情感"
            value={scene.emotion || "neutral"}
            onChange={(e) =>
              onUpdateScene(scene.id, { emotion: e.target.value })
            }
            className={scriptInputClass}
          >
            {EMOTIONS.map((emotion) => (
              <option key={emotion} value={emotion}>
                {EMOTION_LABELS[emotion]}
              </option>
            ))}
          </select>
        </div>
        {(!productionLayout || !videoControls) && (
          <div className="w-24">
            <label className="text-muted-foreground mb-1 block text-sm">
              时长(秒)
            </label>
            <input
              type="number"
              min={1}
              max={60}
              value={scene.duration}
              onChange={(e) => {
                const v = parseInt(e.target.value) || 3;
                onUpdateScene(scene.id, {
                  duration: Math.min(60, Math.max(1, v)),
                });
              }}
              title="超过模型单段时长将自动分段并无缝衔接（最长 60 秒）"
              className={scriptInputClass}
            />
          </div>
        )}
        <div className="w-24">
          <label className="text-muted-foreground mb-1 block text-sm">
            语速
          </label>
          <select
            aria-label="语速"
            value={String(scene.ttsSpeed ?? 1)}
            onChange={(e) =>
              onUpdateScene(scene.id, {
                ttsSpeed: Number(e.target.value),
              })
            }
            title="配音语速，下次生成配音时生效"
            className={scriptInputClass}
          >
            <option value="0.75">0.75x</option>
            <option value="1">1.0x</option>
            <option value="1.25">1.25x</option>
            <option value="1.5">1.5x</option>
            <option value="2">2.0x</option>
          </select>
        </div>
      </div>

      {/* 尾帧衔接下一镜：视频生成用下一镜图片做尾帧（Veo FL 首尾帧插值）。
          仅适合空间连续的相邻镜头（如进门/伸手等连续动作），跳切镜头
          强上会出现变形 morph 感 */}
      <label
        className="text-muted-foreground flex cursor-pointer items-center gap-2 text-sm"
        title="生成本分镜视频时，把下一分镜的图片作为结尾画面（首尾帧插值），实现相邻镜头无缝衔接。适合空间连续的动作衔接，场景跳切不建议开启"
      >
        <input
          type="checkbox"
          checked={!!scene.videoLinkNext}
          disabled={!nextScene}
          onChange={(e) =>
            onUpdateScene(scene.id, { videoLinkNext: e.target.checked })
          }
          className="accent-primary h-4 w-4"
        />
        尾帧衔接下一镜
        {!nextScene && (
          <span className="text-xs opacity-60">（已是最后一镜）</span>
        )}
        {nextScene && scene.videoLinkNext && !nextScene.imageUrl && (
          <span className="text-xs text-amber-500">
            下一镜未出图，生成时将回落普通图生视频
          </span>
        )}
      </label>
    </>
  );

  const frameTools = (
    <div className={productionLayout ? "space-y-3" : "space-y-3 pt-4"}>
      {/* 多候选抽卡档位（批次 2 · 1.4A）：一次生成 N 张，AI 择优后进版本历史点选定稿 */}
      <div className="border-border bg-card/50 space-y-2 rounded-lg border p-2.5">
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground text-xs">生成张数</span>
          <span className="text-muted-foreground text-xs">
            本次消耗 {imageCost * imageCount} 积分
          </span>
        </div>
        <div className="bg-secondary flex rounded-md p-0.5">
          {([1, 2, 4] as const).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setImageCount(n)}
              disabled={scene.imageStatus === "PROCESSING" || isGeneratingImage}
              aria-pressed={imageCount === n}
              className={`flex-1 rounded py-1 text-xs transition-colors disabled:opacity-50 ${productionLayout ? "min-h-8" : ""} ${
                imageCount === n
                  ? "bg-primary text-primary-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {n} 张
            </button>
          ))}
        </div>
        {imageCount > 1 && (
          <p className="text-muted-foreground text-[10px]">
            一次抽 {imageCount} 张，AI
            自动择优选中最佳张，其余存入版本历史可切换
          </p>
        )}
      </div>
      {storyboardReferencesPending && (
        <p className="text-muted-foreground text-xs">
          请在本镜的分镜脚本中完成资产关联或补齐待审核引用，再生成图片。
        </p>
      )}
      <div
        className={
          productionLayout
            ? "flex flex-wrap items-center gap-2"
            : "flex items-center gap-2"
        }
      >
        <ModelSelector
          category="IMAGE"
          value={selectedImageConfig}
          onChange={onImageConfigChange}
          onOpenMultiSelect={onOpenMultiImageDialog}
          showMultiSelectButton={!hasAssetBinding}
          size="sm"
          disabled={scene.imageStatus === "PROCESSING"}
        />
        <button
          onClick={() => onGenerateImage(scene.id, scene, imageCount)}
          disabled={
            scene.imageStatus === "PROCESSING" ||
            isGeneratingImage ||
            hasAssetBinding ||
            storyboardReferencesPending
          }
          className={`bg-primary hover:bg-primary/90 flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm disabled:opacity-50 ${productionLayout ? "text-primary-foreground min-h-10 whitespace-nowrap" : ""}`}
        >
          {scene.imageStatus === "PROCESSING" ? (
            <Loader2 size={16} className="animate-spin" />
          ) : scene.imageStatus === "FAILED" && !scene.imageUrl ? (
            <RefreshCw size={16} />
          ) : scene.imageUrl ? (
            <RefreshCw size={16} />
          ) : (
            <ImageIcon size={16} />
          )}
          {imageActionLabel}
        </button>
      </div>

      {/* 迭代生成：仅已出图时可用。基于「上一版整图」+ 追加指令重生成，
          保留原图构图与画风，只按指令改动。区别于「重新生成」（换随机性）。 */}
      {scene.imageUrl && (
        <div className="border-border bg-card/50 space-y-2 rounded-lg border p-3">
          <div className="flex items-center gap-1.5">
            <Wand2 size={13} className="text-primary" />
            <span className="text-xs font-medium">在当前图基础上调整</span>
            <button
              type="button"
              onClick={handleSuggestIterate}
              disabled={
                iterateSuggesting ||
                scene.imageStatus === "PROCESSING" ||
                isGeneratingImage
              }
              className="text-agent hover:text-agent/80 ml-auto flex items-center gap-1 text-xs transition disabled:cursor-not-allowed disabled:opacity-50"
              title="根据分镜内容，AI 给几条可点选的调整建议"
            >
              {iterateSuggesting ? (
                <Loader2 size={11} className="animate-spin" />
              ) : (
                <Sparkles size={11} />
              )}
              帮我写
            </button>
          </div>
          <textarea
            value={iterateNote}
            onChange={(e) => setIterateNote(e.target.value)}
            rows={2}
            placeholder="描述想调整的地方，例如：把背景改成夜晚、让她笑起来、镜头拉远"
            disabled={scene.imageStatus === "PROCESSING" || isGeneratingImage}
            className="border-border bg-background focus:ring-primary/40 w-full resize-none rounded-md border px-2 py-1.5 text-sm outline-none focus:ring-2 disabled:opacity-50"
          />
          {iterateSuggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {iterateSuggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => appendIterateSuggestion(s)}
                  className="border-agent/40 bg-agent/10 text-agent hover:bg-agent/20 rounded-full border px-2.5 py-1 text-xs transition"
                  title="点击追加到调整指令"
                >
                  + {s}
                </button>
              ))}
            </div>
          )}
          <button
            onClick={() => {
              const note = iterateNote.trim();
              if (!note) return;
              onIterateImage(scene.id, scene, note);
              setIterateNote("");
            }}
            disabled={
              !iterateNote.trim() ||
              scene.imageStatus === "PROCESSING" ||
              isGeneratingImage ||
              hasAssetBinding ||
              storyboardReferencesPending
            }
            className="bg-primary/10 text-primary hover:bg-primary/20 flex w-full items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors disabled:opacity-40"
          >
            <Wand2 size={15} />
            基于此图迭代
          </button>
          <p className="text-muted-foreground text-[10px]">
            *
            以当前图为基础，保留构图与画风，只按你的指令改动；结果存为新版本，可随时切回
          </p>
        </div>
      )}
    </div>
  );

  if (productionLayout) {
    return (
      <article className="border-border bg-card min-w-0 overflow-hidden rounded-2xl border shadow-sm">
        <header className="border-border flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b px-4 py-4 sm:px-6">
          <h2 className="text-xl font-semibold">
            分镜 {String(sceneNumber).padStart(2, "0")}
          </h2>
          <p className="text-muted-foreground text-sm">{scene.duration} 秒</p>
        </header>
        <div className="space-y-5 p-4 sm:p-6">
          <section className="space-y-3" aria-label="分镜脚本">
            {description}
            <details className="border-border rounded-lg border">
              <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium">
                景别、台词与衔接
              </summary>
              <div className="space-y-3 px-3 pb-3">
                {shotType}
                {scriptDetails}
                {speedControl}
              </div>
            </details>
          </section>
          <section
            id="storyboard-references"
            aria-label="参考素材"
            className="border-border scroll-mt-20 space-y-3 border-t pt-4"
          >
            <h3 className="font-medium">参考素材</h3>
            {storyboardAssetSlot && (
              <div className="border-border bg-background rounded-lg border border-dashed p-3">
                {storyboardAssetSlot}
              </div>
            )}
            {assetPanel}
            {characters}
          </section>
          <section
            id="storyboard-first-frame"
            aria-label="本镜首帧"
            className="border-border scroll-mt-20 space-y-3 border-t pt-4"
          >
            <details
              open={!scene.imageUrl || scene.imageStatus === "PROCESSING"}
            >
              <summary className="cursor-pointer text-sm font-medium">
                本镜首帧
                {scene.imageUrl && scene.imageStatus !== "PROCESSING" && (
                  <span className="text-muted-foreground ml-2 font-normal">
                    已有首帧
                  </span>
                )}
              </summary>
              <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(8rem,1fr)_minmax(0,2fr)]">
                <div className="min-w-0">
                  {mediaPreview}
                  {frameComparison}
                  {generationInfo}
                </div>
                {frameTools}
              </div>
            </details>
          </section>
          {videoControls}
        </div>
      </article>
    );
  }

  return (
    <div className="border-border flex min-h-0 w-full min-w-0 flex-col border-l md:w-[30%] md:min-w-[260px] lg:min-w-[320px]">
      <div className="border-border flex items-center justify-between border-b p-4">
        <h2 className="font-semibold">预览 / 编辑</h2>
        {typeof scene.order === "number" && (
          <span className="bg-secondary text-muted-foreground rounded px-2 py-0.5 text-xs">
            分镜 #{sceneNumber}
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div>
          {mediaPreview}
          {videoControls}
        </div>
        <div>{assetPanel}</div>
        {speedControl}
        {characters}
        {frameComparison}
        {generationInfo}
        <div className="space-y-4">
          {shotType}
          {description}
          {storyboardAssetSlot}
          {scriptDetails}
          {frameTools}
        </div>
      </div>
    </div>
  );
}
