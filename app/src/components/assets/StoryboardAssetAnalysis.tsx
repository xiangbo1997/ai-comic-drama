"use client";
import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ModelSelector } from "@/components/ai-models/model-selector";
import { PersonalWritingSkills } from "@/components/screenplay/PersonalWritingSkills";
import type { WritingSkillSnapshot } from "@/lib/screenplay/types";
import {
  ASSET_ANALYSIS_SKILLS,
  type StoryboardAnalysisTask,
  type StoryboardState,
} from "@/lib/assets/storyboard-analysis";
import {
  ASSET_IMAGE_RATIOS,
  type AssetImageRatio,
} from "@/lib/assets/image-options";
import { ASSET_INPUT, ASSET_LABEL, assetRequest } from "./asset-api";
import type { TimedDocument } from "@/lib/timed-storyboard";
import type { AssetKind } from "@/lib/assets/types";
import { EpisodeReferenceBatch } from "./EpisodeReferenceBatch";
import { JimengAssetPrompts } from "./JimengAssetPrompts";
import { AssetDecisions } from "./AssetDecisions";

const endpoint = "/api/assets/storyboard-analysis";
const active = (task?: StoryboardAnalysisTask | null) =>
  task?.status === "PENDING" || task?.status === "PROCESSING";

interface Props {
  projectId?: string;
  source?: { scope: string; version: number; episodeId?: string };
  file?: File;
  enabled: boolean;
  blocked: boolean;
  onBatchSubmitting?: (submitting: boolean) => void;
  onAnalysisWaiting?: (waiting: boolean) => void;
}

export function StoryboardAssetAnalysis({
  projectId,
  source,
  file,
  enabled,
  blocked,
  onBatchSubmitting,
  onAnalysisWaiting,
}: Props) {
  const client = useQueryClient();
  const [model, setModel] = useState({ configId: "", modelId: "" });
  const [builtin, setBuiltin] = useState(true);
  const [personal, setPersonal] = useState<WritingSkillSnapshot[]>([]);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const chooseModel = useCallback((configId: string, modelId: string) => {
    setModel({ configId, modelId });
    setOperationId(crypto.randomUUID());
  }, []);
  const params = new URLSearchParams(projectId ? { projectId } : {});
  if (source) {
    params.set("scope", source.scope);
    params.set("version", String(source.version));
    if (source.episodeId) params.set("episodeId", source.episodeId);
  }
  const queryKey = ["storyboard-asset-analysis", params.toString()];
  const recent = useQuery({
    queryKey,
    queryFn: () =>
      assetRequest<StoryboardAnalysisTask | null>(endpoint + "?" + params),
    enabled,
    refetchInterval: ({ state }) => (active(state.data) ? 2000 : false),
    retry: false,
  });
  const task = recent.data;
  const parentId = task?.parentId;
  const recognition = useQuery({
    queryKey: ["storyboard-recognition", projectId, parentId],
    queryFn: () =>
      assetRequest<StoryboardAnalysisTask>(
        `${endpoint}?${new URLSearchParams({ ...(projectId ? { projectId } : {}), id: parentId ?? "" })}`
      ),
    enabled: enabled && Boolean(parentId),
    retry: false,
  });
  const recognized = task?.stage === "recognize" ? task : recognition.data;
  const savedAssets = new Map(
    recognized?.saved?.map((asset) => [asset.key, asset])
  );
  const stage =
    task?.stage === "recognize" && task.saved
      ? "states"
      : task?.stage === "states" && !task.confirmed
        ? "states"
        : "recognize";
  const update = (next: StoryboardAnalysisTask) =>
    client.setQueryData(queryKey, next);
  const start = useMutation({
    mutationFn: async (action: "recognize" | "states") => {
      const options = {
        ...model,
        builtin,
        personal: personal.map(({ id, version }) => ({ id, version })),
        operationId,
      };
      if (action === "states") {
        const parentId =
          task?.stage === "recognize" && task.saved ? task.id : task?.parentId;
        if (!parentId) throw new Error("请先确认资产清单。");
        return assetRequest<StoryboardAnalysisTask>(endpoint, {
          action,
          parentId,
          ...options,
        });
      }
      let input: unknown;
      if (source) input = { kind: "internal", ...source };
      else if (file) {
        if (/\.(txt|md)$/i.test(file.name)) {
          if (file.size > 1_000_000) throw new Error("文件较长，请按集上传。");
          input = {
            kind: "text",
            label: file.name,
            text: new TextDecoder("utf-8", { fatal: true }).decode(
              await file.arrayBuffer()
            ),
          };
        } else {
          const { readTimedStoryboardFile } =
            await import("@/lib/timed-storyboard-file");
          const document: TimedDocument = await readTimedStoryboardFile(file);
          input = { kind: "boards", label: file.name, boards: document.boards };
        }
      } else throw new Error("请选择一个分镜来源。");
      return assetRequest<StoryboardAnalysisTask>(endpoint, {
        action,
        projectId,
        source: input,
        ...options,
      });
    },
    onSuccess: (next) => {
      if (next.status !== "UNKNOWN") setOperationId(crypto.randomUUID());
      update(next);
    },
  });
  const waiting = start.isPending || active(task);
  useEffect(() => onAnalysisWaiting?.(waiting), [onAnalysisWaiting, waiting]);
  const disabled = waiting || blocked;
  const stageLabel = stage === "states" ? "识别镜头状态" : "识别分镜资产";
  const canRun =
    stage === "states"
      ? Boolean(task?.saved || task?.parentId)
      : Boolean(source || file);
  return (
    <section
      className="border-border space-y-3 rounded-lg border p-3"
      aria-label="模型识别"
    >
      <h3 className="text-base font-semibold">资产提取 Agent</h3>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-44 flex-1">
          <p className="mb-1 text-sm font-medium">识别文字模型</p>
          <ModelSelector
            category="LLM"
            value={model.configId}
            onChange={chooseModel}
            autoSelect
            disabled={disabled}
          />
        </div>
        <Button
          disabled={
            disabled || !model.modelId || !canRun || task?.status === "UNKNOWN"
          }
          onClick={() => start.mutate(stage)}
        >
          {waiting && <Loader2 size={16} className="animate-spin" />}
          {waiting ? `正在${stageLabel}…` : stageLabel}
        </Button>
      </div>
      {stage === "recognize" && (
        <p className="text-muted-foreground text-xs">
          优先识别需连戏的角色、场景、特写和关键道具。普通摆设由视频模型随镜生成。
        </p>
      )}
      <details className="space-y-2">
        <summary className="cursor-pointer text-sm">
          Skill · {builtin ? ASSET_ANALYSIS_SKILLS[stage].label : "自定义"}
          {personal.length ? ` · 个人 ${personal.length} 项` : ""}
        </summary>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={builtin}
            disabled={disabled}
            onChange={(event) => setBuiltin(event.target.checked)}
          />
          {ASSET_ANALYSIS_SKILLS[stage].label} v
          {ASSET_ANALYSIS_SKILLS[stage].version}
        </label>
        <PersonalWritingSkills
          selected={personal}
          disabled={disabled}
          onChange={setPersonal}
        />
      </details>
      {!model.modelId && (
        <p className="text-muted-foreground text-sm">
          请选择已测试的文字模型。{" "}
          <Link href="/settings/ai-models" className="underline">
            打开模型设置
          </Link>
        </p>
      )}
      {waiting && (
        <p role="status" className="text-sm">
          {task?.status === "PENDING"
            ? "已排队。可刷新查看进度。"
            : "正在处理分镜。可刷新查看进度。"}
        </p>
      )}
      {(start.error || recent.error || task?.error) && (
        <p role="alert" className="text-destructive text-sm">
          {start.error?.message ?? recent.error?.message ?? task?.error}
        </p>
      )}
      {recent.isError && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => void recent.refetch()}
        >
          重新读取识别任务
        </Button>
      )}
      {recognized?.status === "COMPLETED" && (
        <AssetDecisions
          key={`decisions-${recognized.id}`}
          decisions={recognized.decisions}
        />
      )}
      {task?.status === "COMPLETED" &&
        task.stage === "recognize" &&
        (task.saved ? (
          <p role="status" className="text-sm">
            已确认 {task.saved.length} 项资产，可识别逐镜状态。
          </p>
        ) : !task.assets?.length ? (
          <p role="status" className="text-muted-foreground text-sm">
            没有需要固定外观的资产，可直接制作片段。需要指定参考图时可在视频画板手动添加。
          </p>
        ) : (
          <RecognitionReview key={task.id} task={task} update={update} />
        ))}
      {task?.status === "COMPLETED" && task.stage === "states" && (
        <StateReview key={task.id} task={task} update={update} />
      )}
      {recognized?.saved && (
        <JimengAssetPrompts
          assets={(recognized.assets ?? [])
            .filter((asset) => savedAssets.has(asset.key))
            .map((asset) => {
              const saved = savedAssets.get(asset.key);
              return {
                ...asset,
                name: saved?.name ?? asset.name,
                displayText: saved?.displayText ?? asset.displayText,
              };
            })}
        />
      )}
      {recognition.isError && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-destructive text-sm">
            无法读取即梦资产提示词。
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void recognition.refetch()}
          >
            重新读取提示词
          </Button>
        </div>
      )}
      {!!task?.saved?.length && (
        <EpisodeReferenceBatch
          key={task.saved.map(({ id }) => id).join("/")}
          projectId={projectId}
          source={source}
          assets={task.saved.map(({ id, name, key }) => ({
            id,
            name,
            kind: key.split(":")[0] as AssetKind,
          }))}
          onSubmitting={onBatchSubmitting}
        />
      )}
    </section>
  );
}

function RecognitionReview({
  task,
  update,
}: {
  task: StoryboardAnalysisTask;
  update: (next: StoryboardAnalysisTask) => void;
}) {
  const client = useQueryClient();
  const assets = task.assets ?? [];
  const [items, setItems] = useState(() =>
    assets.map((asset) => ({
      ...asset,
      enabled: asset.priority === "P0",
      aspectRatio: asset.aspectRatio as AssetImageRatio,
      displayText: asset.displayText ?? "",
    }))
  );
  const [filter, setFilter] = useState<"character" | "location" | "prop">(
    "character"
  );
  const save = useMutation({
    mutationFn: () =>
      assetRequest<StoryboardAnalysisTask>(endpoint, {
        action: "save-assets",
        id: task.id,
        selection: items
          .filter(({ enabled }) => enabled)
          .map(({ key, name, aspectRatio, displayText }) => ({
            key,
            name,
            aspectRatio,
            displayText,
          })),
      }),
    onSuccess: (next) => {
      update(next);
      void client.invalidateQueries({ queryKey: ["assets"] });
    },
  });
  const chosen = items.filter(({ enabled }) => enabled);
  const modify = (key: string, changes: Partial<(typeof items)[number]>) =>
    setItems((prior) =>
      prior.map((item) => (item.key === key ? { ...item, ...changes } : item))
    );
  return (
    <div className="space-y-3">
      <p role="status" className="text-sm">
        {task.source} · {items.length} 个候选 · 已选 {chosen.length} 项主参考
      </p>
      <JimengAssetPrompts assets={items} />
      <div className="flex flex-wrap gap-2">
        {(["character", "location", "prop"] as const).map((kind) => (
          <Button
            key={kind}
            size="sm"
            variant={filter === kind ? "secondary" : "ghost"}
            aria-pressed={filter === kind}
            onClick={() => setFilter(kind)}
          >
            {ASSET_LABEL[kind]}{" "}
            {items.filter((item) => item.kind === kind).length}
          </Button>
        ))}
      </div>
      <fieldset disabled={save.isPending} className="min-w-0 space-y-2">
        {items
          .filter(({ kind, priority }) => kind === filter && priority !== "P2")
          .map((item) => (
            <details
              key={item.key}
              className="border-border space-y-2 rounded-lg border p-2"
            >
              <summary className="cursor-pointer text-sm break-words">
                {item.name} ·{" "}
                {item.priority === "review" ? "待确认" : item.priority} ·{" "}
                {item.appearances.length} 镜
              </summary>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={item.enabled}
                  onChange={(event) =>
                    modify(item.key, { enabled: event.target.checked })
                  }
                />
                准备此资产
              </label>
              <label className="block text-sm">
                资产名称
                <input
                  className={ASSET_INPUT}
                  value={item.name}
                  maxLength={120}
                  onChange={(event) =>
                    modify(item.key, { name: event.target.value })
                  }
                />
              </label>
              <label className="block text-sm">
                画幅
                <select
                  className={ASSET_INPUT}
                  value={item.aspectRatio}
                  onChange={(event) =>
                    modify(item.key, {
                      aspectRatio: event.target.value as AssetImageRatio,
                    })
                  }
                >
                  {ASSET_IMAGE_RATIOS.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              {item.kind === "prop" && (
                <label className="block text-sm">
                  确认的画面文字
                  <textarea
                    className={ASSET_INPUT}
                    value={item.displayText}
                    maxLength={500}
                    onChange={(event) =>
                      modify(item.key, { displayText: event.target.value })
                    }
                  />
                </label>
              )}
              <p className="text-muted-foreground text-sm break-words">
                {item.reason}
              </p>
              <ul className="space-y-1 text-xs">
                {item.appearances.map(({ shot, quote }) => (
                  <li key={shot} className="break-words">
                    {decodeURIComponent(shot)} · {quote}
                  </li>
                ))}
              </ul>
            </details>
          ))}
      </fieldset>
      <details className="text-sm">
        <summary className="cursor-pointer">
          不生成 · {items.filter(({ priority }) => priority === "P2").length}
        </summary>
        <ul className="mt-2 space-y-1">
          {items
            .filter(({ priority }) => priority === "P2")
            .map((item) => (
              <li key={item.key}>
                {item.name} · {item.reason}
              </li>
            ))}
        </ul>
      </details>
      <Button
        disabled={
          save.isPending ||
          !chosen.length ||
          chosen.some(({ name }) => !name.trim())
        }
        onClick={() => save.mutate()}
      >
        {save.isPending ? "正在确认资产清单…" : `确认 ${chosen.length} 项资产`}
      </Button>
      {save.error && (
        <p role="alert" className="text-destructive text-sm">
          {save.error.message}
        </p>
      )}
    </div>
  );
}

function StateReview({
  task,
  update,
}: {
  task: StoryboardAnalysisTask;
  update: (next: StoryboardAnalysisTask) => void;
}) {
  const [states, setStates] = useState(task.states ?? []);
  const confirm = useMutation({
    mutationFn: () =>
      assetRequest<StoryboardAnalysisTask>(endpoint, {
        action: "confirm-states",
        id: task.id,
        states,
      }),
    onSuccess: update,
  });
  const needImages = new Set(
    states.flatMap(({ assetId, variant }) =>
      variant ? [assetId + ":" + variant] : []
    )
  ).size;
  const modify = (index: number, changes: Partial<StoryboardState>) =>
    setStates((before) =>
      before.map((state, position) =>
        position === index ? { ...state, ...changes } : state
      )
    );
  return (
    <div className="space-y-3">
      <p role="status" className="text-sm">
        {task.confirmed ? "状态已确认" : "核对镜头状态"} · {states.length} 条 ·
        建议准备 {needImages} 张状态图
      </p>
      <fieldset
        disabled={confirm.isPending || task.confirmed}
        className="min-w-0 space-y-2"
      >
        {states.map((state, index) => (
          <details
            key={state.assetId + ":" + state.shot}
            className="border-border space-y-2 rounded-lg border p-2"
          >
            <summary className="cursor-pointer text-sm break-words">
              {task.saved?.find(({ id }) => id === state.assetId)?.name ??
                "资产"}{" "}
              · {decodeURIComponent(state.shot)}
            </summary>
            <p className="text-muted-foreground text-xs break-words">
              {state.quote}
            </p>
            <label className="block text-sm">
              入镜状态
              <input
                className={ASSET_INPUT}
                maxLength={500}
                value={state.start}
                onChange={(event) =>
                  modify(index, { start: event.target.value })
                }
              />
            </label>
            <label className="block text-sm">
              出镜状态
              <input
                className={ASSET_INPUT}
                maxLength={500}
                value={state.end}
                onChange={(event) => modify(index, { end: event.target.value })}
              />
            </label>
            <label className="block text-sm">
              首帧状态图名称（选填）
              <input
                className={ASSET_INPUT}
                maxLength={120}
                value={state.variant ?? ""}
                onChange={(event) =>
                  modify(index, { variant: event.target.value || undefined })
                }
              />
            </label>
            {state.variant && (
              <label className="block text-sm">
                该状态可见文字
                <textarea
                  className={ASSET_INPUT}
                  maxLength={500}
                  value={state.displayText ?? ""}
                  onChange={(event) =>
                    modify(index, {
                      displayText: event.target.value || undefined,
                    })
                  }
                />
              </label>
            )}
          </details>
        ))}
      </fieldset>
      {task.confirmed ? (
        <p className="text-muted-foreground text-sm">
          可按上面的状态图名称在对应资产里准备、选定并审核参考图。整套入库时会携带已确认状态。
        </p>
      ) : (
        <Button
          disabled={
            confirm.isPending ||
            states.some(({ start, end }) => !start.trim() || !end.trim())
          }
          onClick={() => confirm.mutate()}
        >
          {confirm.isPending ? "正在确认镜头状态…" : "确认镜头状态"}
        </Button>
      )}
      {confirm.error && (
        <p role="alert" className="text-destructive text-sm">
          {confirm.error.message}
        </p>
      )}
    </div>
  );
}
