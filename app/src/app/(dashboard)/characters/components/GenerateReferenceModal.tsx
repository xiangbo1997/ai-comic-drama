"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Coins, Loader2, Wand2, Upload, X, Sparkles } from "lucide-react";
import { ImageAspectOptions } from "@/components/assets/ImageAspectOptions";
import { assetRequest } from "@/components/assets/asset-api";
import type {
  AssetImageOption,
  AssetImageRatio,
} from "@/lib/assets/image-options";
import { ModelSelector } from "@/components/ai-models";
import type { CharacterListItem } from "@/types";
import type { GenerateOptions } from "./constants";
import { suggestPrompts } from "@/lib/assist-client";
import { useToast } from "@/components/ui/toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

/** 上传参考图大小上限：过大 base64 会撑爆请求体导致模糊失败 */
const MAX_UPLOAD_MB = 10;
const THREE_VIEWS_COST = 9;
/** 表情集单价与三视图每视角同价（服务端复用 COST_THREE_VIEWS_PER_VIEW）× 6 种表情 */
const EXPRESSIONS_COST = 18;

export type CharacterGenerationKind =
  | "reference"
  | "threeViews"
  | "expressions";

async function fetchCredits(): Promise<{ credits: number }> {
  const res = await fetch("/api/user/credits");
  if (!res.ok) throw new Error("获取积分失败");
  return res.json();
}

interface GenerateReferenceModalProps {
  kind?: CharacterGenerationKind;
  characterId: string;
  characters: CharacterListItem[];
  generateOptions: GenerateOptions;
  onOptionsChange: (options: GenerateOptions) => void;
  currentImageIndex: number;
  onClose: () => void;
  onGenerate: (aspectRatio?: AssetImageRatio) => void;
  generatePending: boolean;
}

export function GenerateReferenceModal({
  kind = "reference",
  characterId,
  characters,
  generateOptions,
  onOptionsChange,
  currentImageIndex,
  onClose,
  onGenerate,
  generatePending,
}: GenerateReferenceModalProps) {
  const toast = useToast();
  const character = characters.find((c) => c.id === characterId);
  const hasImages = (character?.referenceImages?.length ?? 0) > 0;
  const isReference = kind === "reference";
  const configId = generateOptions.imageConfigId;
  const modelId = generateOptions.imageModelId;
  const canvas = useQuery({
    queryKey: ["character-reference-canvas", configId, modelId],
    queryFn: () =>
      assetRequest<{ options: AssetImageOption[] }>(
        `/api/assets/image-options?${new URLSearchParams({ configId: configId!, modelId: modelId!, usage: "character-reference" })}`
      ),
    enabled: isReference && Boolean(configId && modelId),
    retry: false,
  });
  const options = canvas.data?.options ?? [];
  const activeRatio =
    options.find((option) => option.value === generateOptions.aspectRatio) ??
    options.find((option) => option.value === "1:1") ??
    options[0];
  const title = isReference
    ? "生成参考图"
    : kind === "threeViews"
      ? "生成三视图"
      : "生成表情集";
  // 与专项生成 API 保持一致：优先使用定妆照，否则使用首张参考图。
  const anchorImage =
    character?.canonicalImageUrl ?? character?.referenceImages?.[0];
  const [readingImage, setReadingImage] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // 提示词 AI 建议（批次 1 · 1.3）：基于角色信息给 2~3 条可点选短句，
  // 点选后追加进自定义提示词（保留已有内容，可继续编辑）。
  const [suggesting, setSuggesting] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);

  const handleSuggest = async () => {
    if (!character || suggesting) return;
    setSuggesting(true);
    try {
      const { suggestions: list } = await suggestPrompts({
        context: "character_reference",
        character: {
          name: character.name,
          gender: character.gender ?? undefined,
          age: character.age ?? undefined,
          description: character.description ?? undefined,
        },
        currentPrompt: generateOptions.customPrompt.trim() || undefined,
      });
      setSuggestions(list);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "提示词建议失败");
    } finally {
      setSuggesting(false);
    }
  };

  // 点选建议：追加到已有自定义提示词末尾（中文顿号分隔），不覆盖
  const appendSuggestion = (text: string) => {
    const cur = generateOptions.customPrompt.trim();
    const next = cur ? `${cur}、${text}` : text;
    onOptionsChange({ ...generateOptions, customPrompt: next });
    // 已选的从候选里移除，避免重复点
    setSuggestions((prev) => prev.filter((s) => s !== text));
  };

  // 余额前置：此前只标单次消耗不显余额，用户连续生成到没钱才撞
  // "积分不足"报错（ux-config P1-5）。与积分页共享 ["credits"] 缓存。
  const { data: creditsData } = useQuery({
    queryKey: ["credits"],
    queryFn: fetchCredits,
    staleTime: 30000,
  });
  const balance = creditsData?.credits;
  // 多候选档位（1 / 2 / 4，缺省 1）：成本 = 单张 × N
  const candidateCount = generateOptions.count ?? 1;
  const perImageCost = generateOptions.source === "none" ? 3 : 5;
  const cost = isReference
    ? perImageCost * candidateCount
    : kind === "threeViews"
      ? THREE_VIEWS_COST
      : EXPRESSIONS_COST;
  const insufficient = typeof balance === "number" && balance < cost;

  const handleImageUpload = (file: File) => {
    setUploadError(null);
    // 前置大小校验 + 读取 loading：大图读 base64 期间界面此前无任何反馈
    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setUploadError(`图片超过 ${MAX_UPLOAD_MB}MB，请压缩后再上传`);
      return;
    }
    setReadingImage(true);
    const reader = new FileReader();
    reader.onload = (e) => {
      const base64 = e.target?.result as string;
      onOptionsChange({ ...generateOptions, uploadedImage: base64 });
      setReadingImage(false);
    };
    reader.onerror = () => {
      setReadingImage(false);
      setUploadError("图片读取失败，请重试");
    };
    reader.readAsDataURL(file);
  };

  // 组件仅在父级为真时挂载，故恒为打开；关闭统一走 onClose。
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[90vh] max-w-md flex-col p-0">
        <DialogHeader className="border-border shrink-0 border-b p-4 text-left">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">
            {isReference
              ? "生成角色参考图，选定形象后可单独生成三视图或表情集"
              : "基于角色定妆照或首张参考图生成，确认配置与积分后提交"}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* 余额前置显示：把"积分不足"拦在点击前 */}
          <div className="bg-secondary/50 flex items-center justify-between rounded-lg px-3 py-2 text-sm">
            <span className="text-muted-foreground flex items-center gap-1.5">
              <Coins size={14} className="text-yellow-400" />
              当前积分
            </span>
            <span
              className={
                insufficient
                  ? "text-destructive font-medium"
                  : "text-foreground font-medium"
              }
            >
              {balance ?? "—"}
              <span className="text-muted-foreground font-normal">
                {" "}
                / 本次消耗 {cost}
              </span>
            </span>
          </div>
          {insufficient && (
            <p className="text-destructive -mt-2 text-xs">
              积分不足以本次生成，
              <Link href="/credits" className="text-primary hover:underline">
                去充值 →
              </Link>
            </p>
          )}

          {/* 多候选抽卡档位（批次 2 · 1.4B）：一次生成 N 张，AI 择优后点选定稿 */}
          {isReference && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-muted-foreground text-sm">
                  生成张数
                </label>
                <span className="text-muted-foreground text-xs">
                  本次消耗 {cost} 积分
                </span>
              </div>
              <div className="bg-secondary flex rounded-lg p-0.5">
                {([1, 2, 4] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() =>
                      onOptionsChange({ ...generateOptions, count: n })
                    }
                    disabled={generatePending}
                    className={`flex-1 rounded-md py-1.5 text-sm transition-colors disabled:opacity-50 ${
                      candidateCount === n
                        ? "bg-primary text-primary-foreground font-medium"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {n} 张
                  </button>
                ))}
              </div>
              {candidateCount > 1 && (
                <p className="text-muted-foreground text-[11px]">
                  一次生成 {candidateCount} 张角色参考图，AI
                  自动择优，生成后挑一张定稿
                </p>
              )}
            </div>
          )}

          <div className="space-y-2">
            <label className="text-muted-foreground text-sm">图片供应商</label>
            <div className="flex items-center gap-2">
              <ModelSelector
                category="IMAGE"
                value={generateOptions.imageConfigId}
                autoSelect={isReference}
                onChange={(configId, modelId) =>
                  onOptionsChange({
                    ...generateOptions,
                    imageConfigId: configId,
                    imageModelId: modelId,
                    aspectRatio: undefined,
                  })
                }
                size="sm"
                disabled={generatePending}
              />
              <span className="text-muted-foreground text-xs">
                选择已测试成功的图像配置
              </span>
            </div>
          </div>

          {isReference && (
            <>
              <ImageAspectOptions
                options={options}
                value={activeRatio?.value}
                disabled={generatePending}
                onChange={(aspectRatio) =>
                  onOptionsChange({ ...generateOptions, aspectRatio })
                }
              />
              {configId && canvas.isFetching && (
                <p role="status" className="text-muted-foreground text-xs">
                  正在读取模型画幅…
                </p>
              )}
              {canvas.error && (
                <p role="alert" className="text-destructive text-xs">
                  {canvas.error.message}。请更换图片模型或重试。
                </p>
              )}
              <div className="space-y-2">
                <label className="text-muted-foreground text-sm">
                  图片来源
                </label>
                <div className="space-y-2">
                  <label className="bg-secondary/50 hover:bg-secondary flex cursor-pointer items-center gap-3 rounded-lg p-3">
                    <input
                      type="radio"
                      name="source"
                      checked={generateOptions.source === "none"}
                      onChange={() =>
                        onOptionsChange({
                          ...generateOptions,
                          source: "none",
                          uploadedImage: null,
                        })
                      }
                      className="text-primary h-4 w-4"
                    />
                    <div className="flex-1">
                      <div className="text-sm font-medium">
                        无参考图（纯 AI 生成）
                      </div>
                      <div className="text-muted-foreground text-xs">
                        每张 3 积分
                      </div>
                    </div>
                  </label>

                  <label className="bg-secondary/50 hover:bg-secondary flex cursor-pointer items-center gap-3 rounded-lg p-3">
                    <input
                      type="radio"
                      name="source"
                      checked={generateOptions.source === "upload"}
                      onChange={() =>
                        onOptionsChange({
                          ...generateOptions,
                          source: "upload",
                        })
                      }
                      className="text-primary h-4 w-4"
                    />
                    <div className="flex-1">
                      <div className="text-sm font-medium">
                        上传新图片作为参考
                      </div>
                      <div className="text-muted-foreground text-xs">
                        每张 5 积分
                      </div>
                    </div>
                  </label>

                  {hasImages && (
                    <label className="bg-secondary/50 hover:bg-secondary flex cursor-pointer items-center gap-3 rounded-lg p-3">
                      <input
                        type="radio"
                        name="source"
                        checked={generateOptions.source === "existing"}
                        onChange={() =>
                          onOptionsChange({
                            ...generateOptions,
                            source: "existing",
                            uploadedImage: null,
                          })
                        }
                        className="text-primary h-4 w-4"
                      />
                      <div className="flex-1">
                        <div className="text-sm font-medium">
                          使用当前图片作为参考
                        </div>
                        <div className="text-muted-foreground text-xs">
                          每张 5 积分 · 基于当前显示的图片优化
                        </div>
                      </div>
                    </label>
                  )}
                </div>
              </div>

              {generateOptions.source === "upload" && (
                <div className="space-y-2">
                  <label className="text-muted-foreground text-sm">
                    上传参考图
                  </label>
                  {generateOptions.uploadedImage ? (
                    <div className="relative">
                      <img
                        src={generateOptions.uploadedImage}
                        alt="参考图预览"
                        className="h-40 w-full rounded-lg object-cover"
                      />
                      <button
                        onClick={() =>
                          onOptionsChange({
                            ...generateOptions,
                            uploadedImage: null,
                          })
                        }
                        className="absolute top-2 right-2 rounded bg-black/50 p-1 hover:bg-red-600"
                        aria-label="移除已上传的参考图"
                      >
                        <X size={16} />
                      </button>
                    </div>
                  ) : (
                    <label className="border-border hover:border-border flex h-32 cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed">
                      {readingImage ? (
                        <>
                          <Loader2
                            size={24}
                            className="text-muted-foreground mb-2 animate-spin"
                          />
                          <span className="text-muted-foreground text-sm">
                            读取图片中...
                          </span>
                        </>
                      ) : (
                        <>
                          <Upload
                            size={24}
                            className="text-muted-foreground mb-2"
                          />
                          <span className="text-muted-foreground text-sm">
                            点击上传图片（不超过 {MAX_UPLOAD_MB}MB）
                          </span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={readingImage}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleImageUpload(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  )}
                  {uploadError && (
                    <p className="text-destructive text-xs">{uploadError}</p>
                  )}
                </div>
              )}

              {generateOptions.source === "existing" && character && (
                <div className="space-y-2">
                  <label className="text-muted-foreground text-sm">
                    当前选中的图片
                  </label>
                  <div className="relative">
                    <img
                      src={character.referenceImages[currentImageIndex]}
                      alt="当前图片"
                      className="h-40 w-full rounded-lg object-cover"
                    />
                    <div className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 text-xs">
                      第 {currentImageIndex + 1} 张
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          {!isReference && (
            <div className="space-y-2">
              <p className="text-muted-foreground text-sm">
                {kind === "threeViews"
                  ? "生成正面、侧面、背面共 3 张角色视图。"
                  : "生成平静、喜悦、愤怒、悲伤、惊讶、羞怯共 6 张表情图。"}
              </p>
              {anchorImage ? (
                <>
                  <img
                    src={anchorImage}
                    alt="生成使用的角色参考图"
                    className="h-40 w-full rounded-lg object-contain"
                  />
                  <p className="text-muted-foreground text-xs">
                    基于
                    {character?.canonicalImageUrl
                      ? "已选定的定妆照"
                      : "首张参考图"}
                    生成，保持角色形象一致。
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground text-xs">
                  {kind === "expressions"
                    ? "请先生成角色参考图，再生成表情集。"
                    : "暂无参考图，将根据角色基础信息生成三视图。"}
                </p>
              )}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-muted-foreground text-sm">
                自定义提示词（可选）
              </label>
              <button
                type="button"
                onClick={handleSuggest}
                disabled={suggesting || !character}
                className="text-agent hover:text-agent/80 flex items-center gap-1 text-xs transition disabled:cursor-not-allowed disabled:opacity-50"
                title="根据角色信息，AI 给几条可点选的调整建议"
              >
                {suggesting ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <Sparkles size={11} />
                )}
                帮我写
              </button>
            </div>
            <textarea
              value={generateOptions.customPrompt}
              onChange={(e) =>
                onOptionsChange({
                  ...generateOptions,
                  customPrompt: e.target.value,
                })
              }
              placeholder="输入额外的描述，如：修改发型为短发、换个表情..."
              className="border-border bg-secondary w-full resize-none rounded-lg border px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              rows={3}
            />
            {suggestions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => appendSuggestion(s)}
                    className="border-agent/40 bg-agent/10 text-agent hover:bg-agent/20 rounded-full border px-2.5 py-1 text-xs transition"
                    title="点击追加到提示词"
                  >
                    + {s}
                  </button>
                ))}
              </div>
            )}
            <p className="text-muted-foreground text-xs">
              提示：将与角色基础信息合并生成
            </p>
            {/* 参考图质量提示（批 5 · H3）：定妆照会被原样喂给模型当长相基准，
                多格拼贴/带道具特写的「设定集」会让模型搞不清该复现哪个视角。
                只说清标准，不做校验——无法可靠自动判断一张图是不是拼贴。 */}
            <p className="text-muted-foreground/80 text-[11px] leading-relaxed">
              定妆照适合：单人、正面全身、纯色背景、无多格拼贴、无文字标注。
            </p>

            {/* 智能引导：已有定妆照 + 填了提示词 + 却选纯 AI 生成时，
                提示改用「当前图片作为参考」，让提示词基于原图改而非重画 */}
            {isReference &&
              hasImages &&
              generateOptions.source === "none" &&
              generateOptions.customPrompt.trim() && (
                <div className="border-agent/40 bg-agent/10 space-y-1.5 rounded-lg border p-2.5">
                  <p className="text-muted-foreground text-xs leading-relaxed">
                    你已有定妆照并填写了提示词。当前是「纯 AI 生成」，模型会
                    <b>忽略现有图片重新画</b>
                    ，效果可能偏差较大。建议改用「使用当前图片作为参考」，让提示词在原图基础上微调。
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      onOptionsChange({
                        ...generateOptions,
                        source: "existing",
                        uploadedImage: null,
                      })
                    }
                    className="text-agent text-xs font-medium hover:underline"
                  >
                    → 改用当前图片作为参考（5 积分）
                  </button>
                </div>
              )}
          </div>
        </div>

        <DialogFooter className="border-border shrink-0 flex-row gap-3 border-t p-4">
          <button
            onClick={onClose}
            className="bg-secondary hover:bg-secondary/80 flex-1 rounded-lg py-2 transition"
          >
            取消
          </button>
          <button
            onClick={() =>
              onGenerate(isReference ? activeRatio?.value : undefined)
            }
            disabled={
              generatePending ||
              insufficient ||
              (isReference &&
                ((configId && !activeRatio) ||
                  readingImage ||
                  (generateOptions.source === "upload" &&
                    !generateOptions.uploadedImage))) ||
              (kind === "expressions" && !anchorImage)
            }
            title={
              insufficient
                ? `积分不足（需 ${cost}，当前 ${balance}），请先充值`
                : undefined
            }
            className="bg-primary hover:bg-primary/90 disabled:bg-secondary flex flex-1 items-center justify-center gap-2 rounded-lg py-2 transition disabled:cursor-not-allowed"
          >
            {generatePending ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                {title}中...
              </>
            ) : (
              <>
                <Wand2 size={16} />
                {title}
                {isReference ? ` · ${candidateCount} 张` : ""}（{cost} 积分）
              </>
            )}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
