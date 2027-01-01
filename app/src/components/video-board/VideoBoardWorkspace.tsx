"use client";
import {
  MUSE_SWITCH_CONFIRM,
  museAccountBlocked,
} from "@/lib/muse2api-settings";
import { MuseReferences } from "./MuseReferences";
import { MuseVoiceSamples } from "./MuseVoiceSamples";
import {
  attachVoiceSamples,
  missingVoiceSpeakers,
  withMuseMedia,
} from "@/lib/muse-voice-samples";

import { VideoBoardImage } from "./VideoBoardImage";

import { EpisodePreview, EpisodeTimeline } from "./EpisodeTimeline";
import { EpisodeAssets, episodeAssets } from "./EpisodeAssets";
import { videoWorkspaceModules } from "@/lib/video-workspaces";
import { Clapperboard, List, Layers, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import {
  MUSE_DURATION_TIERS,
  museRequestDuration,
} from "@/lib/muse2api-settings";
import { ModelSelector, useSelectedModel } from "@/components/ai-models";
import { Button } from "@/components/ui/button";
import { readTimedStoryboardFile } from "@/lib/timed-storyboard-file";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import {
  compileMuseV2Card,
  isMuseV2PilotCard,
} from "@/lib/muse-v2-card-adapter";
import { storyboardVideoCards } from "@/lib/video-board-file";
import {
  linkMissingAssets,
  linkStoryboardFileAssets,
} from "@/lib/video-board-import-assets";
import {
  videoBoardInputCheck,
  VIDEO_BOARD_MAX_IMAGES,
} from "@/lib/video-board-generation";
import { storyboardReferenceDuty } from "@/lib/storyboard-reference-duty";
import {
  CHARACTER_SHEET_INTENT,
  CHARACTER_SHEET_VIDEO_DUTY,
} from "@/lib/assets/character-sheet";
import { VideoBoardVoice } from "./VideoBoardVoice";
import { VideoQualityPanel } from "./VideoQualityPanel";
import {
  continuityGates,
  reviewVideoBoardContinuity,
  inspectVideoBoardContinuity,
} from "@/lib/video-board-continuity";
import { VideoBoardDirector } from "./VideoBoardDirector";
import { VideoBoardReviewTools } from "./VideoBoardReviewTools";
import { BlockingPreviewPanel } from "./BlockingPreviewPanel";
import { JimengCanvasPanel } from "./JimengCanvasPanel";
import { MuseV2PreviewPanel } from "./MuseV2PreviewPanel";
import {
  videoBoardDirectionSchema,
  videoBoardShotSections,
} from "@/lib/video-board-direction";
import type { VideoBoardReference } from "@/lib/video-board-references";
import {
  assetSetMemberCandidates,
  type VideoBoardReferenceCandidate,
} from "@/lib/video-board-references";
import type {
  EpisodeBoardSource,
  VideoBoardCard,
  VideoBoardDocument,
  VideoBoardWorkspace as Workspace,
} from "@/lib/video-board";
import {
  parseVideoBoardMentions,
  allocateVideoBoardReference,
} from "@/lib/video-board-references";
import {
  VideoBoardPrompt,
  mentionLabel,
  referenceLabels,
  boardReferenceImageHref,
} from "./VideoBoardPrompt";

type Result = {
  cost?: number;
  id: string;
  status: string;
  videoUrl?: string;
  duration?: number;
  error?: string;
  canResume?: boolean;
};
type Group = {
  targetSeconds?: number;
  soundStrategy?: string;
  repair?: { reviewId: string; originalId: string; round: number };
  id: string;
  cardId: string;
  operationId?: string;
  cardVersion: number;
  status: string;
  error?: string;
  results: Result[];
  compiledPrompt?: string;
  promptReceipt?: { submitted: string; gateway?: string; gatewayHash?: string };
  preparation?: import("@/lib/director-preparation").DirectionChange[];
  startCheck?: "passed" | "failed" | "uncertain";
  sourcePrompt?: string;
  references?: VideoBoardReference[];
  retryIssue?: string | null;
};
type ApiError = Error & { status?: number };
type OptimizationOperation = {
  cardId: string;
  original: string;
  direction?: string;
  operationId: string;
};
function directionKey(card: VideoBoardCard) {
  if (!card.direction) return "null";
  const direction = videoBoardDirectionSchema.parse(card.direction);
  const ids = new Set(
    direction.shots.flatMap((shot) => shot.referenceIds ?? [])
  );
  return JSON.stringify({
    direction,
    images: card.references
      .filter((ref) => ref.type === "image" && ids.has(ref.id))
      .map((ref) => [ref.id, ref.name, ref.mediaId, ref.contentHash]),
  });
}
async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(
    url,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
  );
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error: ApiError = new Error(data?.error || "请求失败，请重试");
    error.status = response.status;
    throw error;
  }
  return data;
}
const uid = () => crypto.randomUUID();
const activeStatus = (status: string) =>
  ["PENDING", "QUEUED", "PROCESSING", "RUNNING", "SUBMITTING"].includes(status);
function localRead(
  key: string
): { version: number; document: VideoBoardDocument } | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function localWrite(key: string, value: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 浏览器禁用存储时仍可手动保存服务端。 */
  }
}

export function VideoBoardWorkspace({
  projectId,
  onEdit,
  editing,
}: {
  projectId: string;
  onEdit?: () => void;
  editing?: boolean;
}) {
  const [readAttempt, setReadAttempt] = useState(0);
  const { configs, defaultConfig } = useSelectedModel("VIDEO");
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/video-board`;
  const storageKey = `video-board-draft/${projectId}`;
  const lastDraft = useRef<{
    key: string;
    version: number;
    document: VideoBoardDocument;
  } | null>(null);
  const [mode, setMode] = useState<boolean | null>(null);
  const [focus, setFocus] = useState("");
  const [tools, setTools] = useState(false);
  const [pane, setPane] = useState("编辑");
  const workspacePanes = useRef<HTMLDivElement>(null);
  const [taskError, setTaskError] = useState("");
  const [board, setBoard] = useState<Workspace | null>(null);
  const [document, setDocument] = useState<VideoBoardDocument | null>(null);
  const reviews = useMemo(
    () => reviewVideoBoardContinuity(document?.cards ?? []),
    [document?.cards]
  );
  const gates = useMemo(
    () => continuityGates(document?.cards ?? []),
    [document?.cards]
  );
  const documentRef = useRef(document);
  const boardRef = useRef(board);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [undoDocument, setUndoDocument] = useState<VideoBoardDocument | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [autoSave, setAutoSave] = useState(true);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [remoteComparison, setRemoteComparison] =
    useState<VideoBoardDocument | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const reviewPanel = useRef<((id: string) => void) | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [generationError, setGenerationError] = useState<
    Record<string, string>
  >({});
  const [submitting, setSubmitting] = useState<string[]>([]);
  const [uploads, setUploads] = useState<
    Record<
      string,
      | { message: string; imageLayout?: VideoBoardReference["imageLayout"] }
      | undefined
    >
  >({});
  const [mediaBusy, setMediaBusy] = useState<string[]>([]);
  const uploadingCards = useRef(new Set<string>());
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  const [resuming, setResuming] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const retryOperations = useRef(new Map<string, string>());
  const [downloading, setDownloading] = useState(false);
  const [chosenResults, setChosenResults] = useState<Record<string, string>>(
    {}
  );
  const [generationUnknown, setGenerationUnknown] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [importing, setImporting] = useState(false);
  const [importCandidates, setImportCandidates] = useState<
    VideoBoardCard[] | null
  >(null);
  const [importWarnings, setImportWarnings] = useState<
    EpisodeBoardSource["warnings"]
  >([]);
  const [refreshingAssets, setRefreshingAssets] = useState(false);
  const [refreshStatus, setRefreshStatus] = useState("");
  const [structure, setStructure] = useState<{
    cardId: string;
    original: string;
    direction?: string;
    candidate: string;
  } | null>(null);
  const [optimizing, setOptimizing] = useState<string | null>(null);
  const [optimizationUnknown, setOptimizationUnknown] = useState(false);
  const [optimizationConfig, setOptimizationConfig] = useState<string>();
  const [optimizationInstruction, setOptimizationInstruction] = useState("");
  const [optimizationOperation, setOptimizationOperation] =
    useState<OptimizationOperation | null>(null);
  const saveFlight = useRef<Promise<Workspace> | null>(null);
  const saveOperation = useRef<{ body: string; id: string } | null>(null);
  const generationOperation = useRef<{ body: string; id: string } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const operation = JSON.parse(
          localStorage.getItem(`video-board-optimize/${projectId}`) ?? "null"
        );
        if (
          operation?.cardId &&
          operation?.operationId &&
          typeof operation.original === "string"
        ) {
          setOptimizationOperation(operation);
          setOptimizing(operation.cardId);
        }
      } catch {
        /* 本机存储不可用时仍保留服务端操作回执。 */
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [projectId]);
  useEffect(() => {
    if (!optimizationOperation) return;
    let current = true;
    const timer = setInterval(() => {
      void api<{ status: string; prompt?: string; error?: string }>(
        endpoint +
          "/optimize?operationId=" +
          encodeURIComponent(optimizationOperation.operationId)
      )
        .then((receipt) => {
          if (!current || receipt.status === "PROCESSING") return;
          if (receipt.status === "UNKNOWN") {
            setOptimizationUnknown(true);
            setError(
              receipt.error || "优化结果待核对，请核对原模型通道，勿重复提交。"
            );
            return;
          }
          if (receipt.status === "COMPLETED" && receipt.prompt) {
            setError("");
            setStructure({
              cardId: optimizationOperation.cardId,
              original: optimizationOperation.original,
              direction: optimizationOperation.direction,
              candidate: receipt.prompt,
            });
          } else
            setError(receipt.error || "优化未完成，原文已保留，请核对原请求。");
          setOptimizing(null);
          setOptimizationUnknown(false);
          setOptimizationOperation(null);
          localWrite(`video-board-optimize/${projectId}`, undefined);
        })
        .catch((cause) => {
          if (current)
            setError(cause.message + "；正在读取原优化请求，原稿已保留。");
        });
    }, 2500);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [optimizationOperation, endpoint, projectId]);
  async function optimizeCard(card: VideoBoardCard) {
    const operation = {
      cardId: card.id,
      original: card.prompt,
      direction: directionKey(card),
      operationId: uid(),
    };
    setOptimizing(card.id);
    setOptimizationUnknown(false);
    setError("");
    setOptimizationOperation(operation);
    localWrite(`video-board-optimize/${projectId}`, operation);
    try {
      const result = await api<{ prompt: string }>(endpoint + "/optimize", {
        prompt: card.prompt,
        direction: card.direction,
        references: card.references,
        configId: optimizationConfig,
        instruction: optimizationInstruction,
        operationId: operation.operationId,
      });
      setStructure({
        cardId: card.id,
        original: card.prompt,
        direction: operation.direction,
        candidate: result.prompt,
      });
      setOptimizing(null);
      setOptimizationOperation(null);
      localWrite(`video-board-optimize/${projectId}`, undefined);
    } catch (cause) {
      setError((cause as Error).message);
      if ((cause as ApiError).status && (cause as ApiError).status !== 409) {
        setOptimizing(null);
        setOptimizationOperation(null);
        localWrite(`video-board-optimize/${projectId}`, undefined);
      }
    }
  }
  const dirty =
    !!board &&
    !!document &&
    JSON.stringify(document) !== JSON.stringify(board.document);
  const unknownKey = "video-board-unverified/" + projectId;
  const unverified = useRef<Record<string, string>>({});
  const refreshGroups = useCallback(async () => {
    const data = await api<{ groups: Group[] }>(endpoint + "/generate").catch(
      (err) => {
        if (mounted.current)
          setTaskError(
            "任务状态暂时无法读取，已保留编辑内容。请重新核对后再生成。"
          );
        throw err;
      }
    );
    if (mounted.current) {
      setTaskError("");
      setGroups(data.groups ?? []);
      // 按提交操作核对，旧候选或无关卡片的版本号不能代替这一次请求的回执。
      for (const g of data.groups ?? [])
        if (g.operationId && unverified.current[g.cardId] === g.operationId)
          delete unverified.current[g.cardId];
      localWrite(unknownKey, unverified.current);
      setGenerationUnknown(Object.keys(unverified.current));
    }
    return data.groups ?? [];
  }, [endpoint, unknownKey]);
  useEffect(() => {
    let current = true;
    try {
      const previous = JSON.parse(localStorage.getItem(unknownKey) ?? "{}");
      if (previous && typeof previous === "object")
        unverified.current = previous;
    } catch {
      /* 存储不可用时仍读取后台回执。 */
    }
    void api<{ board: Workspace }>(endpoint)
      .then(({ board: next }) => {
        if (!current) return;
        setBoard(next);
        boardRef.current = next;
        const draft = localRead(storageKey);
        if (
          draft?.document &&
          JSON.stringify(draft.document) !== JSON.stringify(next.document)
        ) {
          documentRef.current = draft.document;
          setDocument(draft.document);
          setNotice("已恢复本机未保存草稿，请核对后保存。");
          setConflict(draft.version !== next.version);
        } else {
          documentRef.current = next.document;
          setDocument(next.document);
        }
      })
      .catch((cause) => {
        if (current) setError(cause.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    void refreshGroups().catch(() => {});
    return () => {
      current = false;
    };
  }, [endpoint, refreshGroups, storageKey, unknownKey, readAttempt]);
  useEffect(() => {
    if (!document || !board) return;
    if (dirty) {
      lastDraft.current = { key: storageKey, version: board.version, document };
      localWrite(storageKey, { version: board.version, document });
      return;
    }
    // 手动改回服务器原值后无需再保存。只清理本页刚写的草稿，保留其他标签页的编辑。
    const previous = lastDraft.current;
    if (previous?.key === storageKey) {
      const stored = localRead(storageKey);
      if (
        stored?.version === previous.version &&
        JSON.stringify(stored.document) === JSON.stringify(previous.document)
      )
        localWrite(storageKey, undefined);
      lastDraft.current = null;
    }
  }, [board, dirty, document, storageKey]);
  useEffect(() => {
    if (
      !groups.some((group) => activeStatus(group.status)) &&
      !generationUnknown.length
    )
      return;
    const timer = setInterval(() => {
      void refreshGroups().catch(() => {});
    }, 2500);
    return () => clearInterval(timer);
  }, [groups, generationUnknown, refreshGroups]);
  useEffect(() => {
    if (!dirty) return;
    const listener = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", listener);
    return () => window.removeEventListener("beforeunload", listener);
  }, [dirty]);
  const save = useCallback(async (): Promise<Workspace> => {
    if (saveFlight.current) {
      await saveFlight.current;
      if (
        JSON.stringify(documentRef.current) ===
        JSON.stringify(boardRef.current?.document)
      )
        return boardRef.current!;
    }
    const current = documentRef.current;
    const base = boardRef.current;
    if (!current || !base) throw new Error("画板尚未读取完成");
    if (JSON.stringify(current) === JSON.stringify(base.document)) return base;
    const body = JSON.stringify({
      expectedVersion: base.version,
      document: current,
    });
    if (saveOperation.current?.body !== body)
      saveOperation.current = { body, id: uid() };
    setSaving(true);
    setError("");
    const promise = api<{ board: Workspace }>(endpoint, {
      operationId: saveOperation.current.id,
      expectedVersion: base.version,
      document: current,
    })
      .then(({ board: next }) => {
        boardRef.current = next;
        setBoard(next);
        setConflict(false);
        saveOperation.current = null;
        // 保存期间继续输入的草稿不能被旧回执覆盖。
        if (JSON.stringify(documentRef.current) === JSON.stringify(current)) {
          setDocument(next.document);
          documentRef.current = next.document;
          localWrite(storageKey, undefined);
        }
        setNotice(`保存完成，服务器已确认版本 ${next.version}`);
        return next;
      })
      .catch((cause: ApiError) => {
        if (cause.status === 409) setConflict(true);
        setError(cause.message);
        throw cause;
      })
      .finally(() => {
        setSaving(false);
        saveFlight.current = null;
      });
    saveFlight.current = promise;
    return promise;
  }, [endpoint, storageKey]);
  useEffect(() => {
    if (!autoSave || !dirty || saving || conflict || error) return;
    const timer = setTimeout(() => {
      void save().catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [autoSave, dirty, saving, conflict, error, document, save]);
  function update(next: VideoBoardDocument) {
    if (documentRef.current) setUndoDocument(documentRef.current);
    documentRef.current = next;
    setDocument(next);
    setNotice("");
  }
  function patchCard(id: string, patch: Partial<VideoBoardCard>) {
    const current = documentRef.current;
    if (current)
      update({
        ...current,
        cards: current.cards.map((card) =>
          card.id === id ? { ...card, ...patch } : card
        ),
      });
  }
  function addCards(single = false) {
    if (!document) return;
    if (
      document.cards.length +
        (single ? 1 : Math.max(1, Math.min(20, quantity))) >
      100
    ) {
      setError("画板最多容纳 100 个片段，请减少添加数量。");
      return;
    }
    const cards = Array.from(
      { length: single ? 1 : Math.max(1, Math.min(20, quantity)) },
      (_, index) => ({
        id: uid(),
        title: `生成卡 ${document.cards.length + index + 1}`,
        prompt: "",
        references: [],
        sourceSceneIds: [],
        ...document.defaults,
      })
    );
    setFocus(cards[0].id);
    setTools(false);
    setPane("编辑");
    update({ ...document, cards: [...document.cards, ...cards] });
    setNotice(`已添加 ${cards.length} 张卡片，待保存。`);
  }
  function moveCard(id: string, direction: number) {
    if (!document) return;
    const cards = [...document.cards];
    const index = cards.findIndex((card) => card.id === id);
    const target = index + direction;
    if (target < 0 || target >= cards.length) return;
    [cards[index], cards[target]] = [cards[target], cards[index]];
    update({ ...document, cards });
  }
  function copyCard(card: VideoBoardCard) {
    if (document && document.cards.length >= 100) {
      setError("画板最多容纳 100 个片段。");
      return;
    }
    const copied = uid();
    setFocus(copied);
    if (document)
      update({
        ...document,
        cards: [
          ...document.cards,
          {
            ...structuredClone(card),
            id: copied,
            title: `${card.title} 副本`,
            predecessorCardId: undefined,
          },
        ],
      });
  }
  function removeCard(card: VideoBoardCard) {
    if (!document) return;
    if (
      card.prompt.trim() &&
      !window.confirm(
        `移除“${card.title}”？保存历史仍保留，供应商在途任务不会取消。`
      )
    )
      return;
    if (document.cards.some((item) => item.predecessorCardId === card.id)) {
      setError("后续片段正在使用本段尾帧，请先解除关联再移除。");
      return;
    }
    const i = document.cards.findIndex((c) => c.id === card.id);
    setFocus(document.cards[i + 1]?.id ?? document.cards[i - 1]?.id ?? "");
    update({
      ...document,
      cards: document.cards.filter((item) => item.id !== card.id),
      importWarnings: document.importWarnings?.filter(
        (w) => w.cardId !== card.id
      ),
    });
    setSelected(selected.filter((id) => id !== card.id));
  }
  async function prepareImport(file: File) {
    const current = documentRef.current;
    if (!current) return;
    setImporting(true);
    setError("");
    setImportCandidates(null);
    try {
      const storyboard = await readTimedStoryboardFile(file);
      const cards = storyboardVideoCards(storyboard, current.defaults, {
        staged: true,
      });
      if (current.cards.length + cards.length > 100)
        throw new Error(
          "画板最多 100 张卡片，请分集导出分镜或新建画板再导入。"
        );
      if (!cards.length)
        throw new Error("文件没有可导入的制作段，请检查分镜内容。");
      const linked = linkStoryboardFileAssets(
        storyboard.boards,
        cards,
        boardRef.current?.assets ?? [],
        cardInput(cards[0], current.defaults.videoConfigId).limit
      );
      setImportCandidates(linked.cards);
      setImportWarnings(linked.warnings);
      setPane("编辑");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法读取分镜文件");
    } finally {
      setImporting(false);
    }
  }
  function applyImport() {
    const current = documentRef.current;
    if (!current || !importCandidates) return;
    if (current.cards.length + importCandidates.length > 100) {
      setError("画板最多 100 张卡片，请新建画板再导入。");
      return;
    }
    setFocus(importCandidates[0]?.id ?? "");
    setTools(false);
    setPane("编辑");
    update({
      ...current,
      cards: [...current.cards, ...importCandidates],
      ...(importWarnings.length && {
        importWarnings: [...(current.importWarnings ?? []), ...importWarnings],
      }),
    });
    setImportCandidates(null);
    setNotice(
      "已导入 " +
        importCandidates.length +
        " 张卡片，可核对提示词和时长后生成。" +
        (importWarnings.length
          ? `素材栏有 ${importWarnings.length} 项待核对。`
          : "")
    );
  }
  async function restore(version: number) {
    if (!board) return;
    if (
      dirty &&
      !window.confirm(
        "当前还有未保存输入，恢复历史前请确认已复制需要保留的内容。继续恢复？"
      )
    )
      return;
    setRestoring(version);
    setError("");
    try {
      const result = await api<{ board: Workspace }>(endpoint, {
        action: "restore",
        operationId: uid(),
        expectedVersion: board.version,
        version,
      });
      boardRef.current = result.board;
      setBoard(result.board);
      setSelected([]);
      update(result.board.document);
      setConflict(false);
      localWrite(storageKey, undefined);
      setNotice(`已恢复历史为新版本 ${result.board.version}`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setRestoring(null);
    }
  }
  function usesMuse(card: VideoBoardCard, fallbackId?: string) {
    const id = card.videoConfigId ?? fallbackId ?? defaultConfig?.id;
    const config = configs.find((c) => c.id === id && c.isEnabled !== false);
    return (config?.apiProtocol || config?.provider.apiProtocol) === "muse2api";
  }
  function cardInput(card: VideoBoardCard, fallbackId?: string) {
    const configId = card.videoConfigId ?? fallbackId ?? defaultConfig?.id;
    const config = configs.find(
      (item) => item.id === configId && item.isEnabled !== false
    );
    const muse =
      (config?.apiProtocol || config?.provider.apiProtocol) === "muse2api";
    try {
      const compiled = compileVideoBoardCardPrompt(
        card,
        config?.apiProtocol || config?.provider.apiProtocol
      );
      const { images, limit, issue } = videoBoardInputCheck(
        card,
        compiled,
        config
          ? {
              protocol: config.apiProtocol || config.provider.apiProtocol,
              model: config.selectedModel ?? "",
            }
          : undefined
      );
      const start = card.predecessorCardId
        ? "，含前卡尾帧"
        : card.startImageReferenceId
          ? "，含起画图"
          : "";
      return {
        limit,
        muse,
        images,
        compiled,
        museV2: isMuseV2PilotCard(card)
          ? compileMuseV2Card(card, { preview: true })
          : null,
        usage: `提交图片 ${images}/${limit} 张${start}`,
        issue,
      };
    } catch (cause) {
      return {
        usage: "",
        muse,
        images:
          card.references.filter((r) => r.type === "image").length +
          Number(!!card.predecessorCardId),
        issue: (cause as Error).message,
        limit: VIDEO_BOARD_MAX_IMAGES,
        museV2: isMuseV2PilotCard(card)
          ? compileMuseV2Card(card, { preview: true })
          : null,
      };
    }
  }
  async function refreshAssets() {
    if (refreshingAssets) return;
    setRefreshingAssets(true);
    setRefreshStatus("");
    try {
      const response = await api<{ board: Workspace }>(endpoint);
      if (!mounted.current || !boardRef.current) return;
      // 仅刷新素材，避免覆盖仍在编辑的正文，或把远端的版本号误作草稿基线。
      const next = { ...boardRef.current, assets: response.board.assets };
      boardRef.current = next;
      setBoard(next);
      const current = documentRef.current;
      const { added, cards } = linkMissingAssets(
        current?.cards ?? [],
        [
          ...(next.episodeSource?.warnings ?? []),
          ...(current?.importWarnings ?? []),
        ],
        next.assets
      );
      if (current && added) update({ ...current, cards });
      setRefreshStatus(
        added
          ? `素材已刷新，为缺素材的片段补上 ${added} 处关联，正文和原有关联保持不变。`
          : "素材已刷新，原有关联保持不变。"
      );
    } catch (cause) {
      setRefreshStatus(
        `刷新失败，已保留原素材。请重试。${(cause as Error).message}`
      );
    } finally {
      setRefreshingAssets(false);
    }
  }
  function retryCandidate(resultId: string, switchAccount = false) {
    const key = resultId + (switchAccount ? ":switch" : "");

    if (
      !window.confirm(
        switchAccount
          ? MUSE_SWITCH_CONFIRM
          : "仅重试这个明确失败的候选，沿用其原始输入快照并按实际通道计费。继续？"
      )
    )
      return;
    setRetrying(resultId);
    setError("");
    const operationId = retryOperations.current.get(key) ?? uid();
    retryOperations.current.set(key, operationId);
    void api(endpoint + "/generate", {
      action: "retry",
      resultId,
      operationId,
      ...(switchAccount && { switchAccount: true }),
    })
      .then(() => {
        retryOperations.current.delete(key);
        return refreshGroups();
      })
      .catch((cause: ApiError) => {
        if (cause.status) retryOperations.current.delete(key);
        setError(cause.message);
        void refreshGroups().catch(() => {});
      })
      .finally(() => setRetrying(null));
  }
  async function generate(cardIds: string[]) {
    if (
      !cardIds.length ||
      cardIds.some((id) => mediaBusy.includes(id)) ||
      submitting.length ||
      taskError ||
      cardIds.some((id) => generationUnknown.includes(id))
    )
      return;
    setSubmitting(cardIds);
    setGenerationError({});
    let submitted = false;
    try {
      const current = await save();
      if (
        JSON.stringify(documentRef.current) !== JSON.stringify(current.document)
      )
        throw new Error(
          "保存期间正文还有新修改，请核对后再次生成；尚未提交视频任务。"
        );
      const chosen = current.document.cards.filter((card) =>
        cardIds.includes(card.id)
      );
      for (const card of chosen) {
        const unresolved = parseVideoBoardMentions(
          card.prompt,
          card.references
        ).unresolved;
        if (unresolved.length)
          throw new Error(
            `“${card.title}”还有 ${unresolved.length} 处标记待关联，请先选择素材。`
          );
        if (!card.prompt.trim())
          throw new Error(`请先填写“${card.title}”的提示词。`);
        const { issue } = cardInput(
          card,
          current.document.defaults.videoConfigId
        );
        if (issue) throw new Error(`“${card.title}”${issue}`);
      }
      const currentGates = continuityGates(current.document.cards);
      const pending = cardIds.flatMap(
        (id) => currentGates.get(id)?.pending ?? []
      );
      for (const id of cardIds) {
        const reason = currentGates.get(id)?.conflicts[0];
        if (reason) throw new Error(reason + " 请在导演设置中改好后再生成。");
      }
      const notes = inspectVideoBoardContinuity(current.document.cards).filter(
        (note) => cardIds.includes(note.cardId)
      );
      const unsure = [
        ...pending,
        ...notes.map((n) => n.shotId + " " + n.message),
      ];
      if (
        unsure.length &&
        !window.confirm(
          "有 " +
            unsure.length +
            " 处连戏待确认。\n" +
            unsure.slice(0, 4).join("\n") +
            "\n是否按当前提示词继续生成？生成后请逐镜检查前后是否连贯。"
        )
      )
        return;
      const accept = pending.length ? { acceptPending: true } : {};
      const body = JSON.stringify({
        expectedVersion: current.version,
        cardIds,
        ...accept,
      });
      if (generationOperation.current?.body !== body)
        generationOperation.current = { body, id: uid() };
      submitted = true;
      for (const id of cardIds)
        unverified.current[id] = generationOperation.current.id;
      localWrite(unknownKey, unverified.current);
      await api(`${endpoint}/generate`, {
        operationId: generationOperation.current.id,
        expectedVersion: current.version,
        cardIds,
        ...accept,
      });
      generationOperation.current = null;
      submitted = false;
      for (const id of cardIds) delete unverified.current[id];
      localWrite(unknownKey, unverified.current);
      setGenerationUnknown(Object.keys(unverified.current));
      await refreshGroups();
      setNotice(`已提交 ${cardIds.length} 张卡片，后台正在生成。`);
    } catch (cause) {
      const failure = cause as ApiError;
      setGenerationError(
        Object.fromEntries(cardIds.map((id) => [id, failure.message]))
      );
      if (cardIds.length > 1) setError(failure.message);
      if (submitted && (!failure.status || failure.status >= 500)) {
        setGenerationUnknown(Object.keys(unverified.current));
        void refreshGroups().catch(() => {});
      } else if (submitted) {
        for (const id of cardIds) delete unverified.current[id];
        localWrite(unknownKey, unverified.current);
        setGenerationUnknown(Object.keys(unverified.current));
      }
    } finally {
      setSubmitting([]);
    }
  }
  async function upload(
    card: VideoBoardCard,
    files: FileList | File[] | null,
    imageLayout?: VideoBoardReference["imageLayout"]
  ) {
    if (!files?.length || uploadingCards.current.has(card.id)) return;
    uploadingCards.current.add(card.id);
    const messages: string[] = [];
    setUploadErrors((previous) => ({ ...previous, [card.id]: "" }));
    for (const file of Array.from(files)) {
      setUploads((previous) => ({
        ...previous,
        [card.id]: {
          message: imageLayout
            ? "正在上传四栏视频角色参考图…"
            : `正在上传 ${file.name}…`,
          imageLayout,
        },
      }));
      try {
        const body = new FormData();
        body.set("file", file);
        if (imageLayout) body.set("imageLayout", imageLayout);
        const response = await fetch(`${endpoint}/media`, {
          method: "POST",
          body,
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "上传失败");
        const current = documentRef.current?.cards.find(
          (item) => item.id === card.id
        );
        if (current) {
          const { id: _id, alias: _alias, ...candidate } = result.reference;
          const reference = allocateVideoBoardReference(current.references, {
            ...candidate,
            manual: true,
          });
          patchCard(card.id, {
            references: current.references.some(
              (item) => item.id === reference.id
            )
              ? current.references
              : [...current.references, reference],
          });
        }
        messages.push(`${file.name}：上传成功`);
      } catch (cause) {
        messages.push(`${file.name}：${(cause as Error).message}`);
        setUploadErrors((previous) => ({
          ...previous,
          [card.id]: messages.join("；"),
        }));
      }
    }
    uploadingCards.current.delete(card.id);
    setUploads((previous) => ({ ...previous, [card.id]: undefined }));
    setNotice(messages.join("；"));
  }
  async function downloadSelected() {
    const current = documentRef.current;
    if (!current) return;
    setDownloading(true);
    setError("");
    try {
      const selectedCards = current.cards.filter((card) =>
        selected.includes(card.id)
      );
      const resultIds = selectedCards.map((card) => chosenResults[card.id]);
      if (resultIds.some((id) => !id)) {
        setError("请在每张所选卡片的完成结果上选择“选为批量下载版本”。");
        return;
      }
      const data = await api<{ url: string }>(`${endpoint}/download`, {
        resultIds,
      });
      const link = window.document.createElement("a");
      link.href = data.url;
      link.download = "";
      link.click();
      setNotice(`已打包 ${resultIds.length} 个指定结果与输入版本清单。`);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setDownloading(false);
    }
  }
  if (loading)
    return (
      <section aria-label="视频画板" className="p-6">
        <p role="status">正在读取视频画板…</p>
      </section>
    );
  if (!document || !board)
    return (
      <section className="space-y-3 p-6">
        <p role="alert">{error || "画板未能读取，请重试。"}</p>
        <Button
          onClick={() => {
            setLoading(true);
            setError("");
            setReadAttempt((n) => n + 1);
          }}
        >
          重新读取画板
        </Button>
      </section>
    );
  const selection = document.cards.filter((card) => selected.includes(card.id));
  const blockedSelection = selection.find(
    (card) => cardInput(card, document.defaults.videoConfigId).issue
  );
  const studio =
    mode ??
    Boolean(
      board.episodeSource ||
      projectId.startsWith(videoWorkspaceModules["video-generation"].prefix)
    );
  const activeCard =
    document.cards.find((card) => card.id === focus) ?? document.cards[0];
  function revealMobilePane() {
    requestAnimationFrame(() => {
      const element = workspacePanes.current;
      if (element && element.getBoundingClientRect().top < 0)
        element.scrollIntoView({ block: "start" });
    });
  }
  const strip = {
    cards: document.cards,
    savedCards: board.document.cards,
    groups,
    activeId: activeCard?.id ?? "",
    onActivate: setFocus,
    selected,
    onSelect: setSelected,
    submitting,
    unknown: generationUnknown,
    chosen: chosenResults,
    projectId,
  };
  const pool = episodeAssets(document.cards);
  const catalog = assetSetMemberCandidates(board.assets);
  const busySelection = selection.some(
    (c) =>
      generationUnknown.includes(c.id) ||
      groups.some(
        (g) =>
          g.cardId === c.id &&
          (activeStatus(g.status) || g.status === "UNKNOWN")
      )
  );
  const addReference = (item: VideoBoardReferenceCandidate) => {
    if (!activeCard) return;
    try {
      if (activeCard.references.length >= 80)
        throw new Error("本段参考素材已满，请先移除不用的素材。");
      const reference = allocateVideoBoardReference(activeCard.references, {
        ...item,
        manual: true,
      });
      if (!activeCard.references.some((ref) => ref.id === reference.id)) {
        patchCard(activeCard.id, {
          references: [...activeCard.references, reference],
        });
        setNotice(
          `已将「${item.name}」关联到「${activeCard.title}」，正文保持不变。`
        );
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const assetPanel = activeCard && (
    <EpisodeAssets
      projectId={projectId}
      storyboardHref={board.episodeSource?.href}
      card={activeCard}
      cards={document.cards}
      onActivate={setFocus}
      warnings={[
        ...(board.episodeSource?.warnings ?? []),
        ...(document.importWarnings ?? []),
      ]}
      items={pool}
      candidates={catalog}
      onAdd={addReference}
      refreshing={refreshingAssets}
      refreshStatus={refreshStatus}
      onRefresh={refreshAssets}
      usage={cardInput(activeCard, document.defaults.videoConfigId).usage}
    />
  );
  const importButton = (
    <label className="bg-secondary block cursor-pointer rounded px-3 py-2 text-center text-sm">
      {importing ? "正在读取分镜文件…" : "导入分镜文件"}
      <input
        type="file"
        aria-label="导入分镜文件"
        className="sr-only"
        accept=".json,.zip"
        disabled={importing}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void prepareImport(file);
        }}
      />
    </label>
  );
  const voiceSpeakers = missingVoiceSpeakers(
    document.cards.filter((card) =>
      usesMuse(card, document.defaults.videoConfigId)
    ),
    board.assets
  );
  const boardTools = (
    <aside
      className={
        studio
          ? tools || !activeCard
            ? "grid min-w-0 grid-cols-1 gap-3 p-3 lg:grid-cols-3"
            : "hidden"
          : "min-w-0 space-y-4 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:self-start xl:overflow-y-auto"
      }
    >
      <section className="border-border bg-card space-y-3 rounded-xl border p-4">
        <h2 className="font-semibold">新卡默认设置</h2>
        <p className="text-muted-foreground text-xs">
          修改仅影响之后新建的卡片。
        </p>
        <Settings
          value={document.defaults}
          onChange={(patch) =>
            update({
              ...document,
              defaults: { ...document.defaults, ...patch },
            })
          }
        />
      </section>
      <section className="border-border bg-card space-y-3 rounded-xl border p-4">
        <h2 className="font-semibold">画板卡片 · {document.cards.length}</h2>
        <div className="flex gap-2">
          <input
            aria-label="新增卡片数量"
            type="number"
            min={1}
            max={20}
            value={quantity}
            onChange={(event) => setQuantity(Number(event.target.value) || 1)}
            className="bg-background min-h-10 w-16 rounded border p-2"
          />
          <Button className="min-h-10 flex-1" onClick={() => addCards()}>
            添加空白卡片
          </Button>
        </div>
        {!studio &&
          document.cards.map((card, index) => (
            <a
              key={card.id}
              href={`#video-card-${card.id}`}
              onClick={() => setFocus(card.id)}
              className="hover:bg-secondary block rounded p-2 text-sm"
            >
              {index + 1}. {card.title}
            </a>
          ))}
        {importButton}
        <p className="text-muted-foreground text-xs">
          支持时间分镜导出的 JSON 或 ZIP。
        </p>
      </section>
      <MuseVoiceSamples
        endpoint={endpoint}
        speakers={voiceSpeakers}
        disabled={saving || conflict}
        onAttach={(samples) => {
          const current = documentRef.current;
          if (!current) return { attached: 0, skipped: [] };
          const { cards, ...summary } = attachVoiceSamples(
            current.cards,
            samples,
            (card) =>
              mediaBusy.includes(card.id) ||
              submitting.includes(card.id) ||
              groups.some(
                (g) =>
                  g.cardId === card.id &&
                  (activeStatus(g.status) || g.status === "UNKNOWN")
              ),
            (card) => usesMuse(card, current.defaults.videoConfigId)
          );
          if (summary.attached) update({ ...current, cards });
          return summary;
        }}
      />
      <JimengCanvasPanel
        projectId={projectId}
        version={board.version}
        dirty={dirty}
        onLocate={setFocus}
        onCollected={() => void refreshGroups().catch(() => {})}
      />
      {!studio && assetPanel}
      <details className="border-border rounded-xl border p-4 text-sm">
        <summary className="cursor-pointer font-medium">
          脚本格式与参考视频说明
        </summary>
        <div className="text-muted-foreground mt-3 space-y-2 leading-6">
          <p>
            一张卡片可以包含多个摄影镜头。保留场景、人物、空间锚点、对白和结束状态，设置整卡总时长；普通生成不要求逐镜秒数。
          </p>
          <p>
            输入 @
            后选择具体图片，正文显示“@资产名称-序号”。序号是卡内稳定别名，预检中的图号才是本次附件位置。
          </p>
          <p>
            图片与音色分开关联。音色只用于相应角色台词的配音，不会自动分配给其他人物。当前视频通道支持情况以生成预检回执为准。
          </p>
          <p>
            上传入口当前接收参考图片。参考视频输入尚未接通，不会被当作已发送附件。草稿保存与视频生成是两个独立动作。
          </p>
        </div>
      </details>
    </aside>
  );
  return (
    <section
      aria-label="视频画板"
      className="bg-background text-foreground flex min-h-screen min-w-0 flex-col"
    >
      <header className="border-border space-y-2 border-b p-3 sm:px-5">
        {board.episodeSource?.sourceIssue && (
          <p role="alert" className="text-destructive">
            {board.episodeSource.sourceIssue}
          </p>
        )}
        {board.episodeSource?.evidence && (
          <details className="text-sm">
            <summary className="cursor-pointer py-2">
              本集依据 · 正文 v{board.episodeSource.evidence.revisionNumber} ·
              分镜 v{board.episodeSource.evidence.version} ·{" "}
              {board.episodeSource.evidence.shots.length} 镜
            </summary>
            <div className="max-h-56 overflow-auto">
              {board.episodeSource.assetNotes?.map((note, i) => (
                <p key={i}>{note}</p>
              ))}
              {board.episodeSource.evidence.shots.map((s, i) => (
                <p key={i}>
                  {s.key} · {s.focus} {s.handover}
                </p>
              ))}
            </div>
          </details>
        )}
        {!!board.episodeSource?.preparation?.length && (
          <details className="text-sm">
            <summary className="cursor-pointer py-2">
              查看导入时的导演补齐依据（{board.episodeSource.preparation.length}{" "}
              项）
            </summary>
            <div className="max-h-56 overflow-auto">
              {board.episodeSource.preparation.map((c, i) => (
                <p key={i}>
                  {c.shotId} · {c.value} · {c.reason}
                </p>
              ))}
            </div>
          </details>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Clapperboard size={20} className="text-primary shrink-0" />
            <h1 className="text-lg font-semibold">
              {studio ? "整集生产工作台" : "视频生成画板"}
            </h1>
            {board.episodeSource?.href.startsWith("/storyboards?") && (
              <a
                className="text-primary text-xs underline"
                href={board.episodeSource.href}
              >
                来源分镜
              </a>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setMode(!studio);
                setPane("编辑");
                setTools(false);
              }}
            >
              {studio ? <List size={15} /> : <Layers size={15} />}{" "}
              {studio ? "卡片列表" : "整集制作"}
            </Button>
            {studio && (
              <>
                <Button
                  variant="outline"
                  aria-expanded={tools}
                  onClick={() => setTools(!tools)}
                >
                  画板工具
                </Button>
                <Button variant="outline" onClick={() => addCards(true)}>
                  <Plus size={14} />
                  {activeCard ? "添加片段" : "新建片段"}
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="min-w-0 basis-full text-sm sm:flex-1">
            <span className={studio ? "sr-only" : ""}>画板名称</span>
            <input
              aria-label="画板名称"
              className="border-border bg-card mt-1 block min-h-11 w-full rounded border p-2"
              value={document.name}
              onChange={(event) =>
                update({ ...document, name: event.target.value })
              }
            />
          </label>
          <Button
            className="min-h-11"
            disabled={saving}
            onClick={() => void save().catch(() => {})}
          >
            {saving ? "正在保存画板…" : "保存画板"}
          </Button>
          {(!studio || tools) && (
            <>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => setShowHistory(!showHistory)}
              >
                版本历史
              </Button>
              <Button
                variant="outline"
                disabled={!undoDocument || saving}
                onClick={() => {
                  if (!undoDocument) return;
                  documentRef.current = undoDocument;
                  setDocument(undoDocument);
                  setUndoDocument(null);
                  setNotice("已撤销上次编辑，正文与引用映射同时恢复，请保存。");
                }}
              >
                撤销上次编辑
              </Button>
            </>
          )}
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              aria-label="自动保存"
              checked={autoSave}
              onChange={(event) => setAutoSave(event.target.checked)}
            />
            自动保存
          </label>
          <p
            role="status"
            className="text-muted-foreground self-center text-xs"
          >
            {saving
              ? "正在保存到服务器…"
              : dirty
                ? "有未保存修改，已在本机暂存"
                : `已保存 · 版本 ${board.version}`}
          </p>
        </div>
        {taskError && (
          <div role="alert" className="text-destructive text-sm">
            {taskError}{" "}
            <button
              className="underline"
              onClick={() => void refreshGroups().catch(() => {})}
            >
              重新读取任务
            </button>
          </div>
        )}
        {notice && (
          <p role="status" className="text-primary text-sm break-words">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm break-words">
            {error}
          </p>
        )}
        {conflict && (
          <div className="border-primary/40 space-y-2 rounded border p-3 text-sm">
            <p>
              远端版本可能已有变化。当前输入保留在本机，请先读取远端版本并比较。
            </p>
            <Button
              variant="outline"
              onClick={() =>
                void api<{ board: Workspace }>(endpoint)
                  .then(({ board: next }) => {
                    setBoard(next);
                    setRemoteComparison(next.document);
                    boardRef.current = next;
                    setNotice(
                      `已读取远端版本 ${next.version}，当前草稿保留；保存会在该版本上写入。`
                    );
                    setConflict(false);
                    setAutoSave(false);
                    setError("");
                  })
                  .catch((cause) => setError(cause.message))
              }
            >
              读取远端版本并保留当前草稿
            </Button>
          </div>
        )}
        {remoteComparison && (
          <details open className="border-primary/40 rounded border p-3">
            <summary className="cursor-pointer text-sm">
              远端内容比较（本机草稿保持在卡片中）
            </summary>
            <div className="mt-3 space-y-3">
              {remoteComparison.cards.map((card) => (
                <div key={card.id}>
                  <h3 className="font-medium">远端 · {card.title}</h3>
                  <pre className="bg-card mt-2 max-h-60 overflow-auto rounded p-3 text-sm break-words whitespace-pre-wrap">
                    {card.prompt}
                  </pre>
                </div>
              ))}
            </div>
          </details>
        )}
        {showHistory && (
          <section aria-label="画板历史" className="bg-card rounded border p-3">
            <h2 className="mb-2 font-medium">历史保存版本</h2>
            {board.history.map((item) => (
              <div
                key={item.version}
                className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"
              >
                <span>
                  版本 {item.version} ·{" "}
                  {new Date(item.createdAt).toLocaleString()}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={restoring !== null}
                  onClick={() => void restore(item.version)}
                >
                  {restoring === item.version
                    ? "正在恢复并保存…"
                    : "恢复为新版本"}
                </Button>
              </div>
            ))}
          </section>
        )}
      </header>
      <VideoQualityPanel
        projectId={projectId}
        cards={document.cards}
        groups={groups}
        version={board.version}
        panelRef={reviewPanel}
        onEdit={onEdit}
        editing={editing}
        onDubCandidate={(resultId) => {
          const group = groups.find((g) =>
            g.results.some((r) => r.id === resultId)
          );
          if (!group?.sourcePrompt || !group.references) {
            setError("该候选缺少原始对白或音色资料，请先核对候选来源。");
            return;
          }
          setFocus(group.cardId);
          setPane("编辑");
          requestAnimationFrame(() => {
            const form = globalThis.document.getElementById(
              "voice-" + resultId
            );
            if (form instanceof HTMLDetailsElement) {
              form.open = true;
              form.scrollIntoView({ block: "center" });
              form.querySelector("summary")?.focus();
            } else setError("配音入口暂不可用，请刷新候选记录后再试。");
          });
        }}
        onChange={refreshGroups}
        onLocate={(id) => {
          setFocus(id);
          setPane("编辑");
          requestAnimationFrame(() =>
            globalThis.document
              .getElementById("video-card-" + id)
              ?.scrollIntoView()
          );
        }}
        disabledReason={
          conflict
            ? "画板存在冲突，请先核对新版本。"
            : dirty || saving
              ? "请等画板保存完成，再采用或修复。"
              : taskError || generationUnknown.length || submitting.length
                ? "请先核对生成任务状态。"
                : undefined
        }
      />
      <VideoBoardReviewTools
        timeline={strip}
        boardVersion={board.version}
        disabledReason={
          conflict
            ? "画板存在冲突，请先核对远端版本。"
            : saving
              ? "正在保存画板，完成后会自动预检。"
              : dirty
                ? "预检只核对已保存的版本，请先保存画板。"
                : undefined
        }
        taskError={taskError}
        onReview={(id) => reviewPanel.current?.(id)}
        onLocate={(id) => {
          setFocus(id);
          setPane("编辑");
          requestAnimationFrame(() =>
            globalThis.document
              .getElementById("video-card-" + id)
              ?.scrollIntoView({ block: "center" })
          );
        }}
      />
      <div className="mx-3 sm:mx-5">
        <BlockingPreviewPanel
          cards={document.cards}
          onChangeShot={(cardId, _shotIndex, direction) =>
            patchCard(cardId, { direction })
          }
        />
      </div>
      {studio && tools && boardTools}
      {studio && activeCard && (
        <>
          <div className="px-3 pt-3 sm:px-5 lg:order-last lg:pt-0 lg:pb-3">
            <EpisodeTimeline {...strip} />
          </div>
          <div className="bg-card sticky top-0 z-10 mx-3 mt-2 flex gap-1 rounded-lg border p-1 sm:mx-5 lg:hidden">
            <select
              aria-label="切换工作片段"
              className="bg-background min-h-10 min-w-0 flex-[2] rounded-md border px-1 text-sm"
              value={activeCard.id}
              onChange={(event) => {
                setFocus(event.target.value);
                revealMobilePane();
              }}
            >
              {document.cards.map((card, index) => (
                <option key={card.id} value={card.id}>
                  {String(index + 1).padStart(2, "0")} · {card.title}
                </option>
              ))}
            </select>
            {["编辑", "素材", "预览"].map((tab) => (
              <button
                key={tab}
                aria-pressed={pane === tab}
                className="aria-pressed:bg-secondary aria-pressed:text-primary min-h-10 flex-1 rounded-md text-sm"
                onClick={() => {
                  setPane(tab);
                  revealMobilePane();
                }}
              >
                {tab}
              </button>
            ))}
          </div>
        </>
      )}
      <div
        ref={workspacePanes}
        className={
          studio && activeCard
            ? "grid min-w-0 scroll-mt-14 gap-3 p-3 sm:px-5 lg:h-[max(26rem,calc(100dvh-21rem))] lg:grid-cols-[208px_minmax(0,1fr)_250px] lg:grid-rows-[minmax(0,1fr)] xl:grid-cols-[255px_minmax(0,1fr)_290px]"
            : studio
              ? "min-w-0 p-3 sm:p-6"
              : "grid min-w-0 gap-5 p-3 sm:p-6 xl:grid-cols-[260px_minmax(0,1fr)]"
        }
      >
        {studio && activeCard && (
          <aside
            className={`min-w-0 lg:overflow-y-auto lg:[scrollbar-width:thin] ${pane === "素材" ? "" : "hidden lg:block"}`}
          >
            {assetPanel}
          </aside>
        )}
        {studio && activeCard && (
          <aside
            className={`min-w-0 lg:col-start-3 lg:row-start-1 lg:overflow-y-auto lg:[scrollbar-width:thin] ${pane === "预览" ? "" : "hidden lg:block"}`}
          >
            <EpisodePreview {...strip} />
          </aside>
        )}
        {!studio && boardTools}
        <main
          key={studio ? activeCard?.id : "list"}
          className={
            studio && activeCard
              ? `min-w-0 space-y-3 lg:col-start-2 lg:row-start-1 lg:overflow-y-auto lg:[scrollbar-width:thin] ${pane === "编辑" ? "" : "hidden lg:block"}`
              : "min-w-0 space-y-5"
          }
        >
          <section
            aria-label="批量操作"
            className={
              studio && !activeCard
                ? "hidden"
                : "border-border bg-card flex flex-wrap items-center gap-2 rounded-xl border p-2 text-sm"
            }
          >
            <label className="flex min-h-10 items-center gap-2 text-sm">
              <input
                type="checkbox"
                aria-label="选择全部卡片"
                checked={
                  !!document.cards.length &&
                  selected.length === document.cards.length
                }
                onChange={(event) =>
                  setSelected(
                    event.target.checked
                      ? document.cards.map((card) => card.id)
                      : []
                  )
                }
              />
              全选
            </label>
            <span className="text-muted-foreground text-sm">
              已选 {selection.length} 卡
            </span>
            {(!studio || selection.length > 0) && (
              <>
                {" "}
                <Button
                  variant="outline"
                  disabled={
                    !selection.length ||
                    selection.some((c) => mediaBusy.includes(c.id)) ||
                    !!submitting.length ||
                    busySelection ||
                    !!blockedSelection ||
                    !!taskError ||
                    saving
                  }
                  onClick={() => {
                    if (
                      window.confirm(
                        `保存当前画板并提交所选 ${selection.length} 张卡片？每个候选按实际通道计费。`
                      )
                    )
                      void generate(selection.map((card) => card.id));
                  }}
                >
                  {submitting.length > 1
                    ? "正在提交所选卡片…"
                    : busySelection
                      ? "所选任务正在处理或待核对"
                      : "生成所选卡片"}
                </Button>
                <Button
                  variant="outline"
                  disabled={!selection.length || downloading}
                  onClick={() => void downloadSelected()}
                >
                  {downloading ? "正在打包所选结果…" : "下载所选卡片结果"}
                </Button>
                {blockedSelection && !busySelection && (
                  <p
                    role="status"
                    className="text-destructive basis-full break-words"
                  >
                    “{blockedSelection.title}”
                    {
                      cardInput(
                        blockedSelection,
                        document.defaults.videoConfigId
                      ).issue
                    }
                  </p>
                )}
              </>
            )}
            {studio && !selection.length && (
              <span className="text-muted-foreground text-xs">
                勾选片段后可批量生成或下载
              </span>
            )}
          </section>
          {importCandidates && (
            <section
              aria-label="分镜导入预览"
              className="border-primary/40 bg-card space-y-3 rounded-xl border p-4"
            >
              <h2 className="font-medium">分镜导入预览</h2>
              <p className="text-sm">
                将新增 {importCandidates.length}{" "}
                张卡片。按片段匹配已审核的关键素材，保留原文。
              </p>
              <ol className="max-h-60 space-y-2 overflow-y-auto">
                {importCandidates.map((card) => (
                  <li key={card.id} className="text-muted-foreground text-sm">
                    {card.title} · {card.duration} 秒 ·{" "}
                    {card.prompt.slice(0, 100)}
                    <span className="text-primary block break-words">
                      已匹配 {card.references.length} 张
                      {card.references.map(
                        (ref) =>
                          ` · ${referenceLabels[ref.kind ?? "image"]}「${ref.name}」`
                      )}
                    </span>
                    {importWarnings
                      .filter((item) => item.cardId === card.id)
                      .map((item, i) => (
                        <span
                          key={i}
                          className="block break-words text-amber-700 dark:text-amber-300"
                        >
                          {referenceLabels[item.kind]}「{item.name}」 ·{" "}
                          {item.message}
                        </span>
                      ))}
                  </li>
                ))}
              </ol>
              <div className="flex gap-2">
                <Button onClick={applyImport}>采用导入卡片</Button>
                <Button
                  variant="ghost"
                  onClick={() => setImportCandidates(null)}
                >
                  取消导入
                </Button>
              </div>
            </section>
          )}
          {!document.cards.length && (
            <div className="border-border bg-card space-y-3 rounded-xl border p-8 text-center">
              <h2 className="text-lg font-medium">
                {studio ? "创建第一个片段" : "从一张完整提示词开始"}
              </h2>
              <p className="text-muted-foreground mx-auto max-w-lg text-sm leading-6">
                {studio
                  ? "添加片段或导入时间分镜，即可关联角色、场景和道具，安排站位与摄影镜头，在时间线逐段预览。"
                  : "添加空白卡片后粘贴多镜正文，用 @ 选择实际素材。"}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button onClick={() => addCards(studio)}>
                  {studio ? "添加片段并进入工作台" : "添加第一张卡片"}
                </Button>
                {studio && !tools && importButton}
              </div>
              {studio && !tools && (
                <p className="text-muted-foreground text-xs">
                  支持时间分镜导出的 JSON 或 ZIP 文件。
                </p>
              )}
            </div>
          )}
          {document.cards.map((card, index) => {
            if (studio && card.id !== activeCard?.id) return null;
            const input = cardInput(card, document.defaults.videoConfigId);
            const checks = reviews.filter((r) => r.cardId === card.id);
            const gate = gates.get(card.id);
            const conflict = gate?.conflicts[0];
            const staleDirection =
              structure?.cardId === card.id &&
              !!structure.direction &&
              structure.direction !== directionKey(card);
            const history = groups.filter((group) => group.cardId === card.id);
            const current = history[0];
            const isRunning = history.some((group) =>
              activeStatus(group.status)
            );
            const isSubmitting = submitting.includes(card.id);
            const unknown =
              generationUnknown.includes(card.id) ||
              history.some((group) => group.status === "UNKNOWN");
            const unresolved = parseVideoBoardMentions(
              card.prompt,
              card.references
            ).unresolved;
            return (
              <article
                key={card.id}
                id={`video-card-${card.id}`}
                aria-label={`生成卡 ${index + 1}`}
                onFocusCapture={() => {
                  if (!studio && card.id !== activeCard?.id) setFocus(card.id);
                }}
                className="border-border bg-card min-w-0 space-y-3 rounded-xl border p-3 sm:p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex min-w-0 basis-full items-center gap-2 sm:flex-1 sm:basis-auto">
                    <input
                      type="checkbox"
                      aria-label={`选择卡片 ${index + 1}`}
                      checked={selected.includes(card.id)}
                      onChange={(event) =>
                        setSelected(
                          event.target.checked
                            ? [...selected, card.id]
                            : selected.filter((id) => id !== card.id)
                        )
                      }
                    />
                    {studio && (
                      <strong className="text-primary shrink-0 text-xs tabular-nums">
                        片段 {String(index + 1).padStart(2, "0")} ·{" "}
                        {card.duration} 秒
                      </strong>
                    )}
                    <input
                      aria-label={`卡片 ${index + 1} 名称`}
                      value={card.title}
                      onChange={(event) =>
                        patchCard(card.id, { title: event.target.value })
                      }
                      className="bg-background min-h-11 min-w-0 flex-1 rounded border p-2 font-medium"
                    />
                  </label>
                  <div className="flex flex-wrap gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!index}
                      onClick={() => moveCard(card.id, -1)}
                    >
                      上移
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={index === document.cards.length - 1}
                      onClick={() => moveCard(card.id, 1)}
                    >
                      下移
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => copyCard(card)}
                    >
                      复制卡片
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => removeCard(card)}
                    >
                      移除卡片
                    </Button>
                  </div>
                </div>
                <VideoBoardDirector
                  checks={checks}
                  previousCard={
                    card.predecessorCardId
                      ? document.cards.find(
                          (c) => c.id === card.predecessorCardId
                        )
                      : document.cards[index - 1]
                  }
                  card={card}
                  onChange={(direction) => patchCard(card.id, { direction })}
                />
                <VideoBoardPrompt
                  projectId={projectId}
                  usage={input.usage}
                  prompt={card.prompt}
                  references={card.references}
                  candidates={catalog}
                  onChange={(prompt, references) =>
                    patchCard(card.id, { prompt, references })
                  }
                />
                {studio && (
                  <div className="space-y-2">
                    <Settings
                      value={card}
                      fallbackConfigId={document.defaults.videoConfigId}
                      onChange={(patch) => patchCard(card.id, patch)}
                      compact
                    />
                    {card.videoConfigId &&
                      document.cards.some((c) => !c.videoConfigId) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            update({
                              ...document,
                              cards: document.cards.map((c) =>
                                c.videoConfigId
                                  ? c
                                  : { ...c, videoConfigId: card.videoConfigId }
                              ),
                            });
                            setNotice("已为未选模型的片段设置相同视频模型。");
                          }}
                        >
                          将此模型用于未选模型的片段
                        </Button>
                      )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    className="min-h-11"
                    aria-describedby={`video-input-${card.id}`}
                    disabled={
                      isRunning ||
                      mediaBusy.includes(card.id) ||
                      !!submitting.length ||
                      saving ||
                      unknown ||
                      !!conflict ||
                      !!input.issue ||
                      !!taskError
                    }
                    onClick={() => void generate([card.id])}
                  >
                    {isRunning
                      ? "正在生成本卡视频…"
                      : isSubmitting
                        ? "正在保存并提交本卡…"
                        : current?.status === "FAILED"
                          ? "重试生成本卡视频"
                          : "生成本卡视频"}
                  </Button>
                  <p
                    id={`video-input-${card.id}`}
                    role="status"
                    className="min-w-0 flex-1 basis-44 text-sm break-words"
                  >
                    {input.usage && (
                      <span className="text-muted-foreground block">
                        {input.usage}
                      </span>
                    )}
                    {conflict && (
                      <span className="text-destructive block">
                        {conflict} 请打开导演设置改好，草稿可以保存。
                      </span>
                    )}
                    {!conflict && !!gate?.pending.length && (
                      <span className="text-muted-foreground block">
                        {gate.pending.length}{" "}
                        镜的站位和机位还没核对。可以先到来源分镜用 AI
                        导演细化再更新画板，也可以直接生成，提交时会请你确认。
                      </span>
                    )}
                    {input.issue && (
                      <span className="text-destructive">
                        {input.issue} 草稿可继续保存。
                      </span>
                    )}
                  </p>
                  {unknown && (
                    <Button
                      variant="outline"
                      onClick={() =>
                        void refreshGroups()
                          .then(() =>
                            setNotice(
                              "已读取后台任务。状态未知时请先核对原供应商任务，不要重复下单。"
                            )
                          )
                          .catch((cause) => setError(cause.message))
                      }
                    >
                      核对原任务状态
                    </Button>
                  )}
                </div>
                {card.references.some(
                  (reference) => reference.type === "voice"
                ) && (
                  <p className="text-muted-foreground text-sm">
                    已保存音色关联。音色不会作为视频附件发送。H3/H3 Max
                    可按提示词生成原生声音；指定角色音色需在配音合成中另行完成。
                  </p>
                )}
                {!!unresolved.length && (
                  <p className="text-primary text-sm">
                    本卡还有 {unresolved.length}{" "}
                    处标记待选择素材，保存草稿不受影响。
                  </p>
                )}
                {unknown && (
                  <p role="status" className="text-primary text-sm">
                    原提交结果未知。请先核对原任务，避免重复付费；当前正文已保留。
                  </p>
                )}
                {generationError[card.id] && (
                  <p role="alert" className="text-destructive text-sm">
                    {generationError[card.id]}
                  </p>
                )}
                {current?.error && (
                  <p role="alert" className="text-destructive text-sm">
                    {current.error}
                  </p>
                )}
                <section
                  aria-label="参考素材池"
                  className="border-border space-y-3 rounded-lg border p-3"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    void upload(card, event.dataTransfer.files);
                  }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-medium">
                      参考素材 · {card.references.length}
                    </h3>
                    <label className="bg-secondary min-h-10 cursor-pointer rounded px-3 py-2 text-sm">
                      {(uploads[card.id]?.imageLayout === undefined &&
                        uploads[card.id]?.message) ||
                        "上传参考图片"}
                      <input
                        type="file"
                        aria-label="上传参考图片"
                        className="sr-only"
                        accept="image/png,image/jpeg,image/webp,image/avif"
                        multiple
                        disabled={!!uploads[card.id]}
                        onChange={(event) => {
                          void upload(card, event.target.files);
                          event.target.value = "";
                        }}
                      />
                    </label>
                    <label className="bg-secondary min-h-10 cursor-pointer rounded px-3 py-2 text-sm">
                      {uploads[card.id]?.imageLayout === CHARACTER_SHEET_INTENT
                        ? uploads[card.id]?.message
                        : "上传四栏视频角色参考图"}
                      <input
                        type="file"
                        aria-label="上传四栏视频角色参考图"
                        className="sr-only"
                        accept="image/png,image/jpeg,image/webp,image/avif"
                        multiple
                        disabled={!!uploads[card.id]}
                        onChange={(event) => {
                          void upload(
                            card,
                            event.target.files,
                            CHARACTER_SHEET_INTENT
                          );
                          event.target.value = "";
                        }}
                      />
                    </label>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    可拖入图片。素材顺序改变附件图号，正文别名保持不变。
                  </p>
                  {card.references.map((reference, refIndex) => (
                    <div
                      key={reference.id}
                      className="bg-background flex flex-wrap items-center gap-2 rounded p-2 text-sm"
                    >
                      {reference.mediaId && (
                        <VideoBoardImage
                          src={boardReferenceImageHref(
                            projectId,
                            reference.mediaId
                          )}
                          alt={`${reference.name}参考图`}
                          className="h-12 w-12 shrink-0 rounded object-cover"
                        />
                      )}
                      <span
                        data-reference-label
                        className="min-w-0 flex-1 basis-[calc(100%-4rem)] break-words sm:basis-0"
                      >
                        {mentionLabel(reference.alias)}
                        <span className="text-muted-foreground block text-xs">
                          {reference.type === "voice"
                            ? "角色音色"
                            : referenceLabels[reference.kind ?? "image"] +
                              "参考"}{" "}
                          ·{" "}
                          {reference.purpose ??
                            (reference.type === "voice"
                              ? reference.provider
                              : reference.mediaId?.startsWith("upload:")
                                ? "已上传图片"
                                : "已选素材")}
                        </span>
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!refIndex}
                        onClick={() => {
                          const references = [...card.references];
                          [references[refIndex - 1], references[refIndex]] = [
                            references[refIndex],
                            references[refIndex - 1],
                          ];
                          patchCard(card.id, { references });
                        }}
                      >
                        前移素材
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          const used = parseVideoBoardMentions(
                            card.prompt,
                            card.references
                          ).occurrences.filter(
                            (item) => item.referenceId === reference.id
                          );
                          if (
                            used.length &&
                            !window.confirm(
                              `移除素材并解除正文 ${used.length} 处标记？姓名、动作和对白原文保留。`
                            )
                          )
                            return;
                          let prompt = card.prompt;
                          for (const item of [...used].sort(
                            (a, b) => b.start - a.start
                          ))
                            prompt =
                              prompt.slice(0, item.start) +
                              prompt.slice(item.end);
                          patchCard(card.id, {
                            prompt,
                            references: card.references.filter(
                              (item) => item.id !== reference.id
                            ),
                            ...(card.startImageReferenceId === reference.id
                              ? { startImageReferenceId: undefined }
                              : {}),
                          });
                        }}
                      >
                        移除素材
                      </Button>
                    </div>
                  ))}
                  {!card.references.length && (
                    <p className="text-muted-foreground text-sm">
                      上传参考图片后，可以在提示词中使用 @ 选择图片。
                    </p>
                  )}
                  {uploadErrors[card.id] && (
                    <p role="alert" className="text-destructive text-sm">
                      {uploadErrors[card.id]}
                    </p>
                  )}
                </section>
                {(input.muse || card.muse) && (
                  <MuseReferences
                    card={card}
                    endpoint={endpoint}
                    images={input.images}
                    disabled={
                      isRunning ||
                      isSubmitting ||
                      unknown ||
                      mediaBusy.includes(card.id)
                    }
                    onBusy={(busy) =>
                      setMediaBusy((list) =>
                        busy
                          ? [...list, card.id]
                          : list.filter((id) => id !== card.id)
                      )
                    }
                    onUpdate={(muse) => {
                      const current = documentRef.current?.cards.find(
                        (c) => c.id === card.id
                      );
                      if (current)
                        patchCard(card.id, withMuseMedia(current, muse));
                    }}
                    onShare={(ref) => {
                      const current = documentRef.current;
                      if (!current) return 0;
                      let count = 0;
                      const cards = current.cards.map((c) => {
                        if (
                          c.id === card.id ||
                          !c.references.some(
                            (r) => r.kind === "character" && r.name === ref.role
                          ) ||
                          c.muse?.media.some(
                            (m) => m.id === ref.id || m.role === ref.role
                          ) ||
                          mediaBusy.includes(c.id) ||
                          submitting.includes(c.id) ||
                          groups.some(
                            (g) => g.cardId === c.id && activeStatus(g.status)
                          )
                        )
                          return c;
                        const target = cardInput(
                          c,
                          current.defaults.videoConfigId
                        );
                        if (
                          !target.muse ||
                          target.images + (c.muse?.media.length ?? 0) >= 10
                        )
                          return c;
                        count++;
                        return withMuseMedia(c, {
                          ...c.muse,
                          media: [...(c.muse?.media ?? []), ref],
                        });
                      });
                      if (count) update({ ...current, cards });
                      return count;
                    }}
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() =>
                      setStructure({
                        cardId: card.id,
                        original: card.prompt,
                        candidate: card.prompt,
                      })
                    }
                  >
                    提示词结构候选
                  </Button>
                  <span className="text-muted-foreground text-xs">
                    本地编辑候选，查看差异后采用，不会自动改写正文。
                  </span>
                </div>
                <details className="border-border rounded border p-3">
                  <summary className="cursor-pointer text-sm">
                    AI 提示词优化
                  </summary>
                  <div className="mt-3 space-y-3">
                    <ModelSelector
                      category="LLM"
                      value={optimizationConfig}
                      onChange={(id) => setOptimizationConfig(id)}
                      placeholder="选择文字模型"
                    />
                    <label className="block text-sm">
                      优化要求
                      <input
                        aria-label="提示词优化要求"
                        value={optimizationInstruction}
                        onChange={(event) =>
                          setOptimizationInstruction(event.target.value)
                        }
                        placeholder="例如：保留台词与站位，明确动作衔接"
                        className="bg-background mt-1 min-h-10 w-full rounded border p-2"
                      />
                    </label>
                    <Button
                      variant="outline"
                      disabled={optimizing !== null || !card.prompt.trim()}
                      onClick={() => void optimizeCard(card)}
                    >
                      {optimizing === card.id
                        ? optimizationUnknown
                          ? "优化结果待核对原通道"
                          : "正在优化本卡提示词…"
                        : "生成本卡优化候选"}
                    </Button>
                    <p className="text-muted-foreground text-xs">
                      结果与原稿并列，采用后才改写当前正文；生成失败保留原文。
                    </p>
                  </div>
                </details>
                {structure?.cardId === card.id && (
                  <section
                    aria-label="提示词候选比较"
                    className="border-primary/40 space-y-3 rounded border p-3"
                  >
                    <div className="grid gap-3 md:grid-cols-2">
                      <div>
                        <h3 className="mb-2 text-sm">当前原文</h3>
                        <pre className="bg-background max-h-96 overflow-auto rounded p-3 text-sm break-words whitespace-pre-wrap">
                          {structure.original}
                        </pre>
                      </div>
                      <label className="text-sm">
                        待采用候选
                        <textarea
                          aria-label="待采用提示词候选"
                          className="bg-background mt-2 min-h-64 w-full rounded border p-3"
                          value={structure.candidate}
                          onChange={(event) =>
                            setStructure({
                              ...structure,
                              candidate: event.target.value,
                            })
                          }
                        />
                      </label>
                    </div>
                    {staleDirection && (
                      <p role="alert" className="text-destructive text-sm">
                        导演设置已变化，请核对本镜参考图并重新生成优化候选。
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={staleDirection}
                        onClick={() => {
                          if (card.prompt !== structure.original) {
                            setError(
                              "正文在编辑候选期间已变化，请重新打开比较。"
                            );
                            return;
                          }
                          patchCard(card.id, { prompt: structure.candidate });
                          setStructure(null);
                        }}
                      >
                        采用候选为当前正文
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => setStructure(null)}
                      >
                        保留原文
                      </Button>
                    </div>
                  </section>
                )}
                <details className="border-border rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm">
                    本卡设置、空间锚点与故事版
                  </summary>
                  <div className="mt-3 space-y-3">
                    {!studio && (
                      <Settings
                        value={card}
                        fallbackConfigId={document.defaults.videoConfigId}
                        onChange={(patch) => patchCard(card.id, patch)}
                      />
                    )}
                    <label className="block text-sm">
                      起画图
                      <select
                        aria-label="起画图"
                        value={card.startImageReferenceId ?? ""}
                        onChange={(event) =>
                          patchCard(card.id, {
                            startImageReferenceId:
                              event.target.value || undefined,
                          })
                        }
                        className="bg-background mt-1 min-h-10 w-full rounded border p-2"
                      >
                        <option value="">
                          按参考素材构图（Muse / 即梦 / H3）
                        </option>
                        {card.references
                          .filter(
                            (reference) =>
                              reference.type === "image" &&
                              reference.imageLayout !== CHARACTER_SHEET_INTENT
                          )
                          .map((reference) => (
                            <option key={reference.id} value={reference.id}>
                              {mentionLabel(reference.alias)}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="block text-sm">
                      前卡尾帧衔接
                      <select
                        aria-label="前卡尾帧衔接"
                        value={card.predecessorCardId ?? ""}
                        onChange={(event) =>
                          patchCard(card.id, {
                            predecessorCardId: event.target.value || undefined,
                          })
                        }
                        className="bg-background mt-1 min-h-10 w-full rounded border p-2"
                      >
                        <option value="">不使用前卡尾帧</option>
                        {document.cards.slice(0, index).map((previous) => (
                          <option key={previous.id} value={previous.id}>
                            {previous.title}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="text-muted-foreground text-xs">
                      下方按正文顺序查看分镜。站位、机位和衔接可在导演设置中调整，提交前可核对完整提示词。
                    </p>
                    <ol className="space-y-2">
                      {videoBoardShotSections(card.prompt).map(
                        (part, shotIndex) => (
                          <li
                            key={shotIndex}
                            className="bg-background rounded p-3 text-sm leading-6 break-words whitespace-pre-wrap"
                          >
                            {part}
                          </li>
                        )
                      )}
                    </ol>
                  </div>
                </details>
                <details className="border-border rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm">
                    核对提交图片和提示词
                  </summary>
                  <RequestPreview
                    card={card}
                    projectId={projectId}
                    result={input.compiled}
                    museV2={input.museV2}
                    error={input.issue}
                  />
                </details>
                {history.map((group) => (
                  <section
                    key={group.id}
                    className="border-border space-y-3 rounded-lg border p-3"
                  >
                    <h3 className="text-sm">
                      生成历史 · 输入版本 {group.cardVersion} ·{" "}
                      {group.status === "COMPLETED"
                        ? "视频完成"
                        : group.status === "FAILED"
                          ? "生成失败"
                          : activeStatus(group.status)
                            ? "后台处理中"
                            : group.status}
                    </h3>
                    {group.startCheck && (
                      <p>
                        起始画面 ·{" "}
                        {
                          {
                            passed: "已核对",
                            failed: "未通过，请调整参考图",
                            uncertain: "证据不足，请核对参考图和模型配置",
                          }[group.startCheck]
                        }
                      </p>
                    )}
                    {!!group.preparation?.length && (
                      <details className="border-border rounded border p-3 text-sm">
                        <summary>
                          查看导演补齐依据（{group.preparation.length} 项）
                        </summary>
                        {group.preparation.map((change, i) => (
                          <p key={i}>
                            {change.shotId} · {change.value} · {change.reason}
                          </p>
                        ))}
                      </details>
                    )}
                    {group.compiledPrompt && (
                      <details className="border-border rounded border p-3">
                        <summary className="cursor-pointer text-sm">
                          查看本次提交提示词快照
                        </summary>
                        <p className="text-muted-foreground mt-2 text-xs">
                          当前卡片编辑不会改变此历史输入。Muse 声音参考以本次
                          @Audio 标记为准。
                        </p>
                        <pre className="bg-background mt-2 max-h-80 overflow-auto rounded p-3 text-sm break-words whitespace-pre-wrap">
                          {group.promptReceipt?.submitted ??
                            group.compiledPrompt}
                        </pre>
                        {group.promptReceipt && (
                          <p className="text-xs break-words whitespace-pre-wrap">
                            {group.promptReceipt.gateway
                              ? "网关最终提示词 · " +
                                group.promptReceipt.gateway
                              : group.promptReceipt.gatewayHash
                                ? "网关返回的长文本已保存摘要。"
                                : "网关没有回传最终提示词，以上为应用发送的正文。"}
                          </p>
                        )}
                      </details>
                    )}
                    {group.results.map((result) => (
                      <div key={result.id} className="space-y-2">
                        {result.videoUrl && (
                          <video
                            src={result.videoUrl}
                            controls
                            playsInline
                            preload="metadata"
                            aria-label="卡片视频结果"
                            className="mx-auto max-h-[60vh] w-full rounded bg-black"
                          />
                        )}
                        {result.status === "COMPLETED" && result.videoUrl && (
                          <div className="flex flex-wrap items-center gap-3 text-sm">
                            <span>
                              {result.duration
                                ? `实测 ${result.duration} 秒${group.targetSeconds ? " / 计划 " + group.targetSeconds + " 秒" : ""} · `
                                : ""}
                              视频可下载
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => reviewPanel.current?.(result.id)}
                            >
                              审片与修复
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setChosenResults((previous) => ({
                                  ...previous,
                                  [card.id]: result.id,
                                }))
                              }
                            >
                              {chosenResults[card.id] === result.id
                                ? "已选为批量下载版本"
                                : "选为批量下载版本"}
                            </Button>
                            <a
                              href={`/api/video-board-results/${encodeURIComponent(result.id)}/content?download=1`}
                              download
                              className="text-primary min-h-10 px-2 py-2 underline"
                            >
                              下载这个结果
                            </a>
                          </div>
                        )}
                        {result.status === "COMPLETED" &&
                          result.videoUrl &&
                          group.sourcePrompt &&
                          group.references && (
                            <VideoBoardVoice
                              projectId={projectId}
                              resultId={result.id}
                              sourcePrompt={group.sourcePrompt}
                              references={group.references}
                            />
                          )}
                        {result.status === "FAILED" && group.retryIssue && (
                          <p role="status" className="text-destructive text-sm">
                            原候选无法重试。{group.retryIssue}{" "}
                            请调整本卡后重新生成。
                          </p>
                        )}
                        {result.status === "FAILED" && !group.retryIssue && (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="outline"
                              disabled={
                                retrying !== null || isRunning || isSubmitting
                              }
                              onClick={() => retryCandidate(result.id)}
                            >
                              {retrying === result.id
                                ? "正在重试这个候选…"
                                : "重试这个失败候选"}
                            </Button>
                            {museAccountBlocked(result.error) && (
                              <Button
                                variant="outline"
                                disabled={
                                  retrying !== null || isRunning || isSubmitting
                                }
                                onClick={() => retryCandidate(result.id, true)}
                              >
                                换账号继续
                              </Button>
                            )}
                          </div>
                        )}
                        {result.status === "UNKNOWN" &&
                          result.canResume !== false && (
                            <Button
                              variant="outline"
                              disabled={resuming !== null}
                              onClick={() => {
                                setResuming(result.id);
                                setError("");
                                void api(`${endpoint}/generate`, {
                                  action: "resume",
                                  resultId: result.id,
                                })
                                  .then(() => refreshGroups())
                                  .catch((cause) => setError(cause.message))
                                  .finally(() => setResuming(null));
                              }}
                            >
                              {resuming === result.id
                                ? "正在查询原任务…"
                                : "继续查询原供应商任务"}
                            </Button>
                          )}
                        {result.status === "UNKNOWN" &&
                          result.canResume === false && (
                            <p className="text-primary text-sm">
                              没有拿到供应商的任务编号，无法自动查询，不会重新下单。
                            </p>
                          )}
                        {result.error && (
                          <p role="alert" className="text-destructive text-sm">
                            {result.error}
                          </p>
                        )}
                      </div>
                    ))}
                  </section>
                ))}
              </article>
            );
          })}
        </main>
      </div>
    </section>
  );
}
function Settings({
  compact = false,
  fallbackConfigId,
  value,
  onChange,
}: {
  compact?: boolean;
  fallbackConfigId?: string;
  value: {
    duration: number;
    aspectRatio: VideoBoardCard["aspectRatio"];
    candidateCount?: number;
    videoConfigId?: string;
  };
  onChange: (patch: {
    duration?: number;
    aspectRatio?: VideoBoardCard["aspectRatio"];
    candidateCount?: number;
    videoConfigId?: string;
  }) => void;
}) {
  const { configs, defaultConfig } = useSelectedModel("VIDEO");
  const id = value.videoConfigId ?? fallbackConfigId;
  const selected = id
    ? configs.find((config) => config.id === id)
    : defaultConfig;
  const muse =
    (selected?.apiProtocol || selected?.provider.apiProtocol) === "muse2api";
  const tier = muse ? museRequestDuration(value.duration) : undefined;
  return (
    <div
      className={
        compact
          ? "grid min-w-0 gap-3 sm:grid-cols-2"
          : "grid min-w-0 gap-3 sm:grid-cols-3 xl:grid-cols-1"
      }
    >
      <label className="text-sm">
        整卡时长（秒）
        <input
          aria-label="整卡时长（秒）"
          type="number"
          min={1}
          max={60}
          value={value.duration}
          onChange={(event) =>
            onChange({ duration: Number(event.target.value) || 1 })
          }
          className="border-border bg-background mt-1 min-h-10 w-full rounded border p-2"
        />
      </label>
      {muse && (
        <div className="space-y-1 text-xs">
          <div className="flex flex-wrap gap-1">
            {MUSE_DURATION_TIERS.map((seconds) => (
              <button
                type="button"
                key={seconds}
                className="aria-pressed:bg-secondary rounded border px-2 py-1.5"
                aria-pressed={value.duration === seconds}
                onClick={() => onChange({ duration: seconds })}
              >
                {seconds} 秒
              </button>
            ))}
          </div>
          <p className={tier ? "text-muted-foreground" : "text-destructive"}>
            {tier
              ? `Muse 将请求 ${tier} 秒，成片以实测为准。`
              : "Muse 单次支持 4–30 秒，请调整时长。"}
          </p>
          <p className="text-muted-foreground">
            最多 10 个附件，含图片、声音、视频、文档和前卡尾帧。
          </p>
        </div>
      )}
      <label className="text-sm">
        画幅
        <select
          aria-label="画幅"
          value={value.aspectRatio}
          onChange={(event) =>
            onChange({
              aspectRatio: event.target.value as VideoBoardCard["aspectRatio"],
            })
          }
          className="border-border bg-background mt-1 min-h-10 w-full rounded border p-2"
        >
          <option>9:16</option>
          <option>16:9</option>
          <option>1:1</option>
          <option>21:9</option>
          <option>4:3</option>
          <option>3:4</option>
        </select>
      </label>
      <label className="text-sm">
        候选数量
        <select
          aria-label="候选数量"
          value={value.candidateCount ?? 1}
          onChange={(event) =>
            onChange({ candidateCount: Number(event.target.value) })
          }
          className="border-border bg-background mt-1 min-h-10 w-full rounded border p-2"
        >
          {[1, 2, 3, 4].map((count) => (
            <option key={count} value={count}>
              {count} 个独立任务
            </option>
          ))}
        </select>
      </label>
      <div className="min-w-0 space-y-1 text-sm">
        <span>视频模型</span>
        <ModelSelector
          category="VIDEO"
          value={id}
          onChange={(id) => onChange({ videoConfigId: id })}
          placeholder="选择视频模型"
        />
      </div>
    </div>
  );
}
function RequestPreview({
  card,
  projectId,
  result,
  museV2,
  error,
}: {
  card: VideoBoardCard;
  projectId: string;
  result?: ReturnType<typeof compileVideoBoardCardPrompt>;
  museV2?: ReturnType<typeof compileMuseV2Card>;
  error?: string | null;
}) {
  if (!result)
    return (
      <>
        <p className="text-muted-foreground mt-3 text-sm">{error}</p>
        <MuseV2PreviewPanel card={card} result={museV2} />
      </>
    );
  return (
    <div className="mt-3 space-y-2 text-sm">
      <p className="text-muted-foreground">
        这是当前草稿预览，源正文不会被改写。前卡尾帧若启用将占图1；实际提交版本见生成历史，通道支持由服务端再次校验。
      </p>
      <ol aria-label="送出图片与用途" className="space-y-2">
        {card.predecessorCardId && (
          <li>
            图1 · 前卡实际尾帧 · {storyboardReferenceDuty(undefined, true)}
          </li>
        )}
        {result.referenceManifest.map((reference) => (
          <li
            key={reference.referenceId}
            className="flex min-w-0 items-start gap-3 rounded border p-2"
          >
            {reference.mediaId && (
              <VideoBoardImage
                src={boardReferenceImageHref(projectId, reference.mediaId)}
                alt={`${reference.name} · ${reference.purpose}`}
                className="h-20 w-20 shrink-0 rounded object-contain"
              />
            )}
            <span className="min-w-0 break-words">
              图{reference.slot} · {reference.name}
              {result.compilerVersion === "video-board-muse-v4" &&
                " · @Image" + reference.slot}
              <span className="text-muted-foreground block">
                {reference.purpose} ·{" "}
                {reference.imageLayout === CHARACTER_SHEET_INTENT
                  ? CHARACTER_SHEET_VIDEO_DUTY
                  : storyboardReferenceDuty(
                      reference.kind,
                      reference.inputRole === "first-frame"
                    )}
              </span>
              {(reference.revisionId || reference.contentHash) && (
                <span className="text-muted-foreground block text-xs break-all">
                  素材版本 {reference.revisionId ?? reference.contentHash}
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
      <pre className="bg-background max-h-96 overflow-auto rounded p-3 font-sans leading-6 break-words whitespace-pre-wrap">
        {result.submissionPrompt}
      </pre>
      <MuseV2PreviewPanel card={card} result={museV2} />
    </div>
  );
}
