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
import { uploadImageName } from "@/lib/assets/image-name";
import { clipText, writeClipText } from "@/lib/clip-prompt";
import {
  addClipAsset,
  directClip,
  imageLabel,
  linkClipAssets,
  syncImageNames,
} from "@/lib/video-clip-assets";
import {
  deskTool,
  studioTool,
  VideoStudio,
  type StudioTool,
} from "./VideoStudio";

import { videoPageHref } from "@/lib/video-page";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useMemo,
} from "react";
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
import { linkStoryboardFileAssets } from "@/lib/video-board-import-assets";
import {
  videoBoardInputCheck,
  VIDEO_BOARD_MAX_IMAGES,
} from "@/lib/video-board-generation";
import {
  CHARACTER_SHEET_INTENT,
  CHARACTER_SHEET_LABEL,
} from "@/lib/assets/character-sheet";
import { VideoBoardVoice } from "./VideoBoardVoice";
import { VideoQualityPanel } from "./VideoQualityPanel";
import {
  continuityGates,
  reviewVideoBoardContinuity,
  inspectVideoBoardContinuity,
} from "@/lib/video-board-continuity";
import { cutIssues, cutName, mendCuts } from "@/lib/stage-cuts";
import { VideoBoardDirector } from "./VideoBoardDirector";
import { VideoBoardReviewTools } from "./VideoBoardReviewTools";
import { BlockingPreviewPanel } from "./BlockingPreviewPanel";
import { JimengCanvasPanel } from "./JimengCanvasPanel";
import { MuseV2PreviewPanel } from "./MuseV2PreviewPanel";
import { videoBoardDirectionSchema } from "@/lib/video-board-direction";
import type { VideoBoardReference } from "@/lib/video-board-references";
import { takeNumbers } from "@/lib/episode-timeline";
import { assetSetMemberCandidates } from "@/lib/video-board-references";
import type {
  EpisodeBoardSource,
  VideoBoardCard,
  VideoBoardDocument,
  VideoBoardWorkspace as Workspace,
} from "@/lib/video-board";
import { parseVideoBoardMentions } from "@/lib/video-board-references";
import { referenceLabels, boardReferenceImageHref } from "./references";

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
// 3D 只在打开导演台时下载。
const StageDesk = lazy(() =>
  import("./stage/StageDesk").then((file) => ({ default: file.StageDesk }))
);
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
  clip = 1,
  tool: openedTool,
}: {
  projectId: string;
  /** 打开时先看第几段。 */
  clip?: number;
  /** 打开时先展开哪项功能。 */
  tool?: string;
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
  const [focus, setFocus] = useState("");
  const [tool, setTool] = useState<StudioTool | undefined>(() =>
    studioTool(openedTool)
  );
  const [desk, setDesk] = useState(() => deskTool(openedTool));
  const [deskShot, setDeskShot] = useState(0);
  const [taskError, setTaskError] = useState("");
  const [board, setBoard] = useState<Workspace | null>(null);
  const [document, setDocument] = useState<VideoBoardDocument | null>(null);
  const cuts = useMemo(
    () => cutIssues(document?.cards ?? []),
    [document?.cards]
  );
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
  const [restoring, setRestoring] = useState<number | null>(null);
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
  const [generationUnknown, setGenerationUnknown] = useState<string[]>([]);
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
            setError(receipt.error || "改写结果没收到，请稍后再看。");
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
          } else setError(receipt.error || "没改成，原来的文字还在。");
          setOptimizing(null);
          setOptimizationUnknown(false);
          setOptimizationOperation(null);
          localWrite(`video-board-optimize/${projectId}`, undefined);
        })
        .catch((cause) => {
          if (current)
            setError(cause.message + "；正在重新读取，原来的文字还在。");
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
        candidate: clipText(result.prompt).text,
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
  const shotCards = useRef<Set<string>>(undefined);
  const unverified = useRef<Record<string, string>>({});
  const refreshGroups = useCallback(async () => {
    const data = await api<{ groups: Group[] }>(endpoint + "/generate").catch(
      (err) => {
        if (mounted.current)
          setTaskError(
            "暂时读不到拍摄进度，改过的内容都还在。请重新读取后再拍。"
          );
        throw err;
      }
    );
    if (mounted.current) {
      setTaskError("");
      setGroups(data.groups ?? []);
      shotCards.current = new Set(
        (data.groups ?? []).map(({ cardId }) => cardId)
      );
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
          setNotice("上次有没保存完的改动，已经帮你找回来，会自动保存。");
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
    if (!current || !base) throw new Error("还没读取完，请稍等");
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
      .then(({ board: saved }) => {
        // 缺图名单只在读取时按最新清单算，保存的回执里没有。
        const known = boardRef.current?.episodeSource;
        const next = {
          ...saved,
          episodeSource: saved.episodeSource && {
            ...saved.episodeSource,
            ...(known && {
              warnings: known.warnings,
              assetsUnlisted: known.assetsUnlisted,
            }),
          },
        };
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
        setNotice("");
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
  function undoEdit() {
    if (!undoDocument) return;
    documentRef.current = undoDocument;
    setDocument(undoDocument);
    setUndoDocument(null);
    setNotice("已经撤回上一步改动。");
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
  function patchDirection(id: string, direction: VideoBoardCard["direction"]) {
    const card = documentRef.current?.cards.find((item) => item.id === id);
    if (card) patchCard(id, directClip(card, direction));
  }
  function addCard() {
    if (!document) return;
    if (document.cards.length >= 100) {
      setError("一集最多 100 段。");
      return;
    }
    const card = {
      id: uid(),
      title: `补拍 ${document.cards.length + 1}`,
      prompt: "",
      references: [],
      sourceSceneIds: [],
      ...document.defaults,
    };
    setFocus(card.id);
    update({ ...document, cards: [...document.cards, card] });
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
      setError("一集最多 100 段。");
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
    if (document.cards.some((item) => item.predecessorCardId === card.id)) {
      setError(
        "后面有一段接着它的最后一帧拍，请先在那一段的“怎么拍”里改掉，再去掉这一段。"
      );
      return;
    }
    const i = document.cards.findIndex((c) => c.id === card.id);
    if (
      !window.confirm(
        `去掉第 ${i + 1} 段“${card.title}”？正在拍的不会停，以后能从“历史版本”里找回来。`
      )
    )
      return;
    setFocus(document.cards[i + 1]?.id ?? document.cards[i - 1]?.id ?? "");
    update({
      ...document,
      cards: document.cards.filter((item) => item.id !== card.id),
      importWarnings: document.importWarnings?.filter(
        (w) => w.cardId !== card.id
      ),
    });
    setNotice(`去掉了“${card.title}”。`);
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
        throw new Error("一集最多 100 段，请分集导出分镜再导入。");
      if (!cards.length)
        throw new Error("文件里没有能拍的镜头，请检查是不是分镜页下载的文件。");
      const linked = linkStoryboardFileAssets(
        storyboard.boards,
        cards,
        boardRef.current?.assets ?? [],
        cardInput(cards[0], current.defaults.videoConfigId).limit
      );
      setImportCandidates(linked.cards);
      setImportWarnings(linked.warnings);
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
      setError("一集最多 100 段，请分集导入。");
      return;
    }
    setFocus(importCandidates[0]?.id ?? "");
    setTool(undefined);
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
        " 段。" +
        (importWarnings.length
          ? `还缺 ${importWarnings.length} 样图，在“这一段用到的”里补。`
          : "")
    );
  }
  async function restore(version: number) {
    if (!board) return;
    if (dirty && !window.confirm("还有没保存的改动，恢复以后会丢掉。继续吗？"))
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
      update(result.board.document);
      setConflict(false);
      localWrite(storageKey, undefined);
      setNotice("已经回到那一版。");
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
          ? "，含开场画面"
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
  /** 导演在对话里改过画板，或者刚从素材页回来，把最新的读进来。没保存的输入不动。 */
  async function reload() {
    const unchanged =
      JSON.stringify(documentRef.current) ===
      JSON.stringify(boardRef.current?.document);
    if (unchanged && !saveFlight.current) {
      const { board: next } = await api<{ board: Workspace }>(endpoint);
      if (
        mounted.current &&
        !saveFlight.current &&
        JSON.stringify(documentRef.current) ===
          JSON.stringify(boardRef.current?.document)
      ) {
        boardRef.current = next;
        documentRef.current = next.document;
        setBoard(next);
        setDocument(next.document);
      }
    }
    await refreshGroups();
  }
  async function refreshAssets() {
    if (refreshingAssets) return;
    setRefreshingAssets(true);
    setRefreshStatus("");
    try {
      const response = await api<{ board: Workspace }>(endpoint);
      if (!mounted.current || !boardRef.current) return;
      // 仅刷新素材，避免覆盖仍在编辑的正文，或把远端的版本号误作草稿基线。
      const next = {
        ...boardRef.current,
        assets: response.board.assets,
        episodeSource: response.board.episodeSource,
      };
      boardRef.current = next;
      setBoard(next);
      const current = documentRef.current;
      const linked = linkClipAssets(
        current?.cards ?? [],
        [
          ...(next.episodeSource?.warnings ?? []),
          ...(current?.importWarnings ?? []),
        ],
        next.assets
      );
      const { added } = linked;
      // 拍过的片段不改名字，还没读到拍摄记录时也不改。
      const cards = shotCards.current
        ? syncImageNames(
            linked.cards,
            assetSetMemberCandidates(next.assets),
            shotCards.current
          )
        : linked.cards;
      if (current && cards.some((card, index) => card !== current.cards[index]))
        update({ ...current, cards });
      setRefreshStatus(
        added ? `刚做好的图已经放进片段，一共 ${added} 处。` : ""
      );
    } catch (cause) {
      setRefreshStatus(
        `没读到最新的素材，片段里原来的图都还在。${(cause as Error).message}`
      );
    } finally {
      setRefreshingAssets(false);
    }
  }
  const relink = useRef(refreshAssets);
  useEffect(() => {
    relink.current = refreshAssets;
  });
  // 打开页面、从素材页回来时，把新做好的同名素材补上。
  const opened = !!board;
  useEffect(() => {
    if (!opened) return;
    const run = () => {
      if (!window.document.hidden && !uploadingCards.current.size)
        void relink.current();
    };
    const timer = setTimeout(run, 0);
    window.document.addEventListener("visibilitychange", run);
    return () => {
      clearTimeout(timer);
      window.document.removeEventListener("visibilitychange", run);
    };
  }, [opened]);
  function retryCandidate(resultId: string, switchAccount = false) {
    const key = resultId + (switchAccount ? ":switch" : "");

    if (
      !window.confirm(
        switchAccount
          ? MUSE_SWITCH_CONFIRM
          : "按上次的内容再拍一次，会重新扣积分，没拍成会退回。继续吗？"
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
  /** agreed 是作者看过报价后同意的合计积分，提醒已经写在报价里，不再弹窗。 */
  async function generate(
    cardIds: string[],
    agreed?: number
  ): Promise<string | undefined> {
    if (
      !cardIds.length ||
      cardIds.some((id) => mediaBusy.includes(id)) ||
      submitting.length ||
      taskError ||
      cardIds.some((id) => generationUnknown.includes(id))
    )
      return "还有没核对完的任务，请先核对，再拍新的。";
    setSubmitting(cardIds);
    setGenerationError({});
    let submitted = false;
    try {
      const current = await save();
      if (
        JSON.stringify(documentRef.current) !== JSON.stringify(current.document)
      )
        throw new Error("刚才又改了内容，还没提交。请再点一次。");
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
            `“${card.title}”还有 ${unresolved.length} 处 @ 没选图，请先选好。`
          );
        if (!card.prompt.trim())
          throw new Error(`“${card.title}”还没写拍什么。`);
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
        if (reason) throw new Error(reason + " 请在“怎么拍”里改好再拍。");
      }
      const notes = inspectVideoBoardContinuity(current.document.cards).filter(
        (note) => cardIds.includes(note.cardId)
      );
      const unsure = [
        ...pending,
        ...cutIssues(current.document.cards)
          .filter(({ cardId }) => cardIds.includes(cardId))
          .map((cut) => cutName(cut) + "，" + cut.message),
        ...notes.map((n) => n.shotId + " " + n.message),
      ];
      if (
        agreed === undefined &&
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
      const accept = {
        ...(pending.length && { acceptPending: true }),
        ...(agreed !== undefined && { maxCost: agreed }),
      };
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
      if (agreed === undefined)
        setNotice(`已提交 ${cardIds.length} 张卡片，后台正在生成。`);
    } catch (cause) {
      const failure = cause as ApiError;
      setGenerationError(
        Object.fromEntries(cardIds.map((id) => [id, failure.message]))
      );
      if (agreed === undefined && cardIds.length > 1) setError(failure.message);
      if (submitted && (!failure.status || failure.status >= 500)) {
        setGenerationUnknown(Object.keys(unverified.current));
        void refreshGroups().catch(() => {});
      } else if (submitted) {
        for (const id of cardIds) delete unverified.current[id];
        localWrite(unknownKey, unverified.current);
        setGenerationUnknown(Object.keys(unverified.current));
      }
      return failure.message;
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
    const list = Array.from(files);
    const number = (documentRef.current?.cards ?? []).findIndex(
      ({ id }) => id === card.id
    );
    for (const [done, file] of list.entries()) {
      setUploads((previous) => ({
        ...previous,
        [card.id]: {
          message: imageLayout
            ? "正在上传人物拼图…"
            : `正在上传第 ${done + 1} 张…`,
          imageLayout,
        },
      }));
      try {
        const body = new FormData();
        body.set("file", file);
        // 相机和截图自动起的文件名看不懂，按第几段起名。
        body.set(
          "name",
          uploadImageName(
            file.name.replace(` · ${CHARACTER_SHEET_LABEL}`, ""),
            `第 ${number + 1} 段参考图`
          )
        );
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
          const next = addClipAsset(current, candidate);
          patchCard(card.id, next);
          messages.push(
            `“${next.references.at(-1)?.alias.slice(1) ?? candidate.name}”放进来了。`
          );
        }
      } catch (cause) {
        messages.push(
          `${list.length > 1 ? `第 ${done + 1} 张` : "图"}没传上：${(cause as Error).message}`
        );
        setUploadErrors((previous) => ({
          ...previous,
          [card.id]: messages.join(" "),
        }));
      }
    }
    uploadingCards.current.delete(card.id);
    setUploads((previous) => ({ ...previous, [card.id]: undefined }));
    setNotice(messages.join(" "));
  }
  /** 先露出来再滚过去，它可能收在折叠区里。 */
  function reveal(id: string) {
    requestAnimationFrame(() => {
      const element = window.document.getElementById(id);
      for (
        let parent = element?.parentElement;
        parent;
        parent = parent.parentElement
      )
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      if (element instanceof HTMLDetailsElement) element.open = true;
      element?.scrollIntoView({ block: "center" });
      element?.querySelector("summary")?.focus();
    });
  }
  function inspect(resultId: string) {
    setTool("check");
    requestAnimationFrame(() => reviewPanel.current?.(resultId));
  }
  if (loading)
    return (
      <section aria-label="视频画板" className="p-6">
        <p role="status">正在读取…</p>
      </section>
    );
  if (!document || !board)
    return (
      <section className="space-y-3 p-6">
        <p role="alert">{error || "没读出来，请重试。"}</p>
        <Button
          onClick={() => {
            setLoading(true);
            setError("");
            setReadAttempt((n) => n + 1);
          }}
        >
          重新读取
        </Button>
      </section>
    );
  const activeCard =
    document.cards.find((card) => card.id === focus) ??
    document.cards[clip - 1] ??
    document.cards[0];
  const strip = {
    cards: document.cards,
    savedCards: board.document.cards,
    groups,
    activeId: activeCard?.id ?? "",
    submitting,
    unknown: generationUnknown,
    chosen: {},
    projectId,
  };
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
  const voicesTool = (
    <>
      {" "}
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
    </>
  );
  const jimengTool = (
    <>
      {" "}
      <JimengCanvasPanel
        projectId={projectId}
        version={board.version}
        dirty={dirty}
        onLocate={setFocus}
        onCollected={() => void refreshGroups().catch(() => {})}
      />
    </>
  );
  const alerts = (
    <>
      {" "}
      {taskError && (
        <div role="alert" className="text-destructive text-sm">
          {taskError}{" "}
          <button
            className="underline"
            onClick={() => void refreshGroups().catch(() => {})}
          >
            重新读取
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="text-primary text-sm break-words">
          {notice}
          {notice.startsWith("去掉了") && undoDocument && (
            <button
              type="button"
              className="ml-2 min-h-10 underline"
              onClick={undoEdit}
            >
              放回来
            </button>
          )}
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
            别的地方也改过这一集。你这边的改动还在，先看看那边改了什么，再决定留哪个。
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
                    "下面是那边的内容。点“保存这些改动”会用你这边的盖过去。"
                  );
                  setConflict(false);
                  setAutoSave(false);
                  setError("");
                })
                .catch((cause) => setError(cause.message))
            }
          >
            看看那边改了什么
          </Button>
        </div>
      )}
      {remoteComparison && (
        <details open className="border-primary/40 rounded border p-3">
          <summary className="cursor-pointer text-sm">那边的内容</summary>
          <div className="mt-3 space-y-3">
            {remoteComparison.cards.map((card) => (
              <div key={card.id}>
                <h3 className="font-medium">{card.title}</h3>
                <pre className="bg-card mt-2 max-h-60 overflow-auto rounded p-3 text-sm break-words whitespace-pre-wrap">
                  {card.prompt}
                </pre>
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
  const historyTool = (
    <>
      {" "}
      {
        <section aria-label="画板历史" className="bg-card rounded border p-3">
          <h2 className="mb-2 font-medium">以前保存的样子</h2>
          {board.history.map((item) => (
            <div
              key={item.version}
              className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"
            >
              <span>{new Date(item.createdAt).toLocaleString("zh-CN")}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={restoring !== null}
                onClick={() => void restore(item.version)}
              >
                {restoring === item.version ? "正在恢复…" : "回到这一版"}
              </Button>
            </div>
          ))}
        </section>
      }
    </>
  );
  const qualityTool = (
    <>
      {" "}
      <VideoQualityPanel
        projectId={projectId}
        cards={document.cards}
        groups={groups}
        version={board.version}
        expanded
        panelRef={reviewPanel}
        onEdit={onEdit}
        editing={editing}
        onDubCandidate={(resultId) => {
          const group = groups.find((g) =>
            g.results.some((r) => r.id === resultId)
          );
          if (!group?.sourcePrompt || !group.references) {
            setError("这一条没有留下台词，没法单独配音。");
            return;
          }
          setFocus(group.cardId);
          reveal("voice-" + resultId);
        }}
        onChange={refreshGroups}
        onLocate={(id) => {
          setFocus(id);
          reveal("video-clip");
        }}
        disabledReason={
          conflict
            ? "别的地方也改过，请先处理上面的提示。"
            : dirty || saving
              ? "正在保存，请稍等。"
              : taskError || generationUnknown.length || submitting.length
                ? "有一段还没收到结果，请先核对。"
                : undefined
        }
      />
    </>
  );
  const reviewTool = (
    <>
      {" "}
      <VideoBoardReviewTools
        timeline={strip}
        boardVersion={board.version}
        disabledReason={
          conflict
            ? "别的地方也改过，请先处理上面的提示。"
            : saving
              ? "正在保存，保存完自动检查。"
              : dirty
                ? "先保存改动，再检查。"
                : undefined
        }
        taskError={taskError}
        onReview={inspect}
        onLocate={(id) => {
          setFocus(id);
          reveal("video-clip");
        }}
      />
    </>
  );
  const blockingTool = (
    <>
      {" "}
      <BlockingPreviewPanel
        cards={document.cards}
        onChangeShot={(cardId, _shotIndex, direction) =>
          patchDirection(cardId, direction)
        }
      />
    </>
  );
  const importPreview = (
    <>
      {" "}
      {importCandidates && (
        <section
          aria-label="要导入的片段"
          className="border-primary/40 bg-card space-y-3 rounded-xl border p-4"
        >
          <h2 className="font-medium">要导入的片段</h2>
          <p className="text-sm">
            会加进来 {importCandidates.length} 段，同名的图已经配好。
          </p>
          <ol className="max-h-60 space-y-2 overflow-y-auto">
            {importCandidates.map((card) => (
              <li key={card.id} className="text-muted-foreground text-sm">
                {card.title} · {card.duration} 秒 · {card.prompt.slice(0, 100)}
                <span className="text-primary block break-words">
                  配好 {card.references.length} 张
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
            <Button onClick={applyImport}>加进来</Button>
            <Button variant="ghost" onClick={() => setImportCandidates(null)}>
              不要了
            </Button>
          </div>
        </section>
      )}
    </>
  );
  const cardParts = (card: VideoBoardCard, index: number) => {
    const input = cardInput(card, document.defaults.videoConfigId);
    const checks = reviews.filter((r) => r.cardId === card.id);
    const gate = gates.get(card.id);
    const conflict = gate?.conflicts[0];
    const staleDirection =
      structure?.cardId === card.id &&
      !!structure.direction &&
      structure.direction !== directionKey(card);
    const history = groups.filter((group) => group.cardId === card.id);
    const numbers = takeNumbers(history);
    const current = history[0];
    const isRunning = history.some((group) => activeStatus(group.status));
    const isSubmitting = submitting.includes(card.id);
    const unknown =
      generationUnknown.includes(card.id) ||
      history.some((group) => group.status === "UNKNOWN");
    return {
      input,
      voiceless: input.muse
        ? missingVoiceSpeakers([card], board.assets).map(({ name }) => name)
        : undefined,
      gate,
      conflict,
      history,
      current,
      isRunning,
      isSubmitting,
      unknown,
      head: (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex min-w-0 basis-full items-center gap-2 sm:flex-1 sm:basis-auto">
              <input
                aria-label={`第 ${index + 1} 段名称`}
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
              <Button size="sm" variant="ghost" onClick={() => copyCard(card)}>
                复制这一段
              </Button>
            </div>
          </div>
          <div className="border-t pt-3">
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              onClick={() => removeCard(card)}
            >
              去掉这一段
            </Button>
          </div>
        </>
      ),
      director: (
        <>
          <VideoBoardDirector
            checks={checks}
            previousCard={
              card.predecessorCardId
                ? document.cards.find((c) => c.id === card.predecessorCardId)
                : document.cards[index - 1]
            }
            card={card}
            onChange={(direction) =>
              patchCard(card.id, directClip(card, direction))
            }
          />
        </>
      ),
      settings: (
        <>
          {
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
                      setNotice("没选模型的段都用上了。");
                    }}
                  >
                    别的段也用这个模型
                  </Button>
                )}
            </div>
          }
        </>
      ),
      notes: (
        <>
          {card.references.some((reference) => reference.type === "voice") && (
            <p className="text-muted-foreground text-sm">
              选好的声音不会直接发给视频模型。想让同一个人每段声音一样，用“更多”里的“声音样本”，或者剪辑时再配音。
            </p>
          )}
          {unknown && (
            <p role="status" className="text-primary text-sm">
              交出去了但没收到结果。先点上面的核对，别急着重拍，免得花两次。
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
        </>
      ),
      muse: (
        <>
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
                if (current) patchCard(card.id, withMuseMedia(current, muse));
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
                  const target = cardInput(c, current.defaults.videoConfigId);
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
        </>
      ),
      optimize: (
        <>
          <details className="border-border rounded border p-3">
            <summary className="cursor-pointer text-sm">让 AI 帮忙改写</summary>
            <div className="mt-3 space-y-3">
              <ModelSelector
                category="LLM"
                value={optimizationConfig}
                onChange={(id) => setOptimizationConfig(id)}
                placeholder="选文字模型"
              />
              <label className="block text-sm">
                想怎么改
                <input
                  aria-label="想怎么改"
                  value={optimizationInstruction}
                  onChange={(event) =>
                    setOptimizationInstruction(event.target.value)
                  }
                  placeholder="比如：台词别动，动作写细一点"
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
                    ? "结果没收到，请核对"
                    : "正在改写…"
                  : "改写一版看看"}
              </Button>
              <p className="text-muted-foreground text-xs">
                改好放在旁边给你比，点了采用才会换。
              </p>
            </div>
          </details>
        </>
      ),
      compare: (
        <>
          {structure?.cardId === card.id && (
            <section
              aria-label="改写前后对比"
              className="border-primary/40 space-y-3 rounded border p-3"
            >
              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 text-sm">原来的</h3>
                  <pre className="bg-background max-h-96 overflow-auto rounded p-3 text-sm break-words whitespace-pre-wrap">
                    {clipText(structure.original).text}
                  </pre>
                </div>
                <label className="text-sm">
                  改写的
                  <textarea
                    aria-label="改写的文字"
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
                  站位或图刚改过，请重新改写一版。
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={staleDirection}
                  onClick={() => {
                    if (card.prompt !== structure.original) {
                      setError("原文刚才又改了，请重新改写。");
                      return;
                    }
                    patchCard(
                      card.id,
                      writeClipText(card, { text: structure.candidate })
                    );
                    setStructure(null);
                  }}
                >
                  用改写的
                </Button>
                <Button variant="ghost" onClick={() => setStructure(null)}>
                  还用原来的
                </Button>
              </div>
            </section>
          )}
        </>
      ),
      anchors: (
        <>
          <details className="border-border rounded-lg border p-3">
            <summary className="cursor-pointer text-sm">
              开场画面和接着上一段拍
            </summary>
            <div className="mt-3 space-y-3">
              <label className="block text-sm">
                开场画面
                <select
                  aria-label="开场画面"
                  value={card.startImageReferenceId ?? ""}
                  onChange={(event) =>
                    patchCard(card.id, {
                      startImageReferenceId: event.target.value || undefined,
                    })
                  }
                  className="bg-background mt-1 min-h-10 w-full rounded border p-2"
                >
                  <option value="">不指定，让模型照参考图来</option>
                  {card.references
                    .filter(
                      (reference) =>
                        reference.type === "image" &&
                        reference.imageLayout !== CHARACTER_SHEET_INTENT
                    )
                    .map((reference) => (
                      <option key={reference.id} value={reference.id}>
                        {imageLabel(reference)}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block text-sm">
                接着哪一段的最后一帧拍
                <select
                  aria-label="接着哪一段的最后一帧拍"
                  value={card.predecessorCardId ?? ""}
                  onChange={(event) =>
                    patchCard(card.id, {
                      predecessorCardId: event.target.value || undefined,
                    })
                  }
                  className="bg-background mt-1 min-h-10 w-full rounded border p-2"
                >
                  <option value="">不接</option>
                  {document.cards.slice(0, index).map((previous) => (
                    <option key={previous.id} value={previous.id}>
                      {previous.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </details>
        </>
      ),
      request: (
        <>
          <details className="border-border rounded-lg border p-3">
            <summary className="cursor-pointer text-sm">
              看看会发给模型什么
            </summary>
            <RequestPreview
              card={card}
              projectId={projectId}
              result={input.compiled}
              museV2={input.museV2}
              error={input.issue}
            />
          </details>
        </>
      ),
      record: (
        <>
          {history.map((group, position) => (
            <section
              key={group.id}
              className="border-border space-y-3 rounded-lg border p-3"
            >
              <h3 className="text-sm">
                第 {history.length - position} 次拍 ·{" "}
                {group.status === "COMPLETED"
                  ? "拍好了"
                  : group.status === "FAILED"
                    ? "没拍成"
                    : activeStatus(group.status)
                      ? "正在拍"
                      : "没收到结果"}
              </h3>
              {group.startCheck && (
                <p>
                  开场画面 ·{" "}
                  {
                    {
                      passed: "已核对",
                      failed: "未通过，请调整参考图",
                      uncertain: "没看准，请自己看一眼",
                    }[group.startCheck]
                  }
                </p>
              )}
              {!!group.preparation?.length && (
                <details className="border-border rounded border p-3 text-sm">
                  <summary>
                    看看导演补了什么（{group.preparation.length} 项）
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
                    看看这次发给模型的文字
                  </summary>
                  <p className="text-muted-foreground mt-2 text-xs">
                    这是当时发出去的，之后再改不影响它。
                  </p>
                  <pre className="bg-background mt-2 max-h-80 overflow-auto rounded p-3 text-sm break-words whitespace-pre-wrap">
                    {group.promptReceipt?.submitted ?? group.compiledPrompt}
                  </pre>
                  {group.promptReceipt && (
                    <p className="text-xs break-words whitespace-pre-wrap">
                      {group.promptReceipt.gateway
                        ? "模型那边实际用的：" + group.promptReceipt.gateway
                        : group.promptReceipt.gatewayHash
                          ? "模型那边改写过，文字太长没存全。"
                          : ""}
                    </p>
                  )}
                </details>
              )}
              {group.results.map((result) => (
                <div key={result.id} className="space-y-2">
                  {numbers.has(result.id) && (
                    <p className="text-sm font-medium">
                      第 {numbers.get(result.id)} 条
                      <span className="text-muted-foreground ml-2 font-normal">
                        要用它，在上面的播放器里选，再点“就用这条”。
                      </span>
                    </p>
                  )}
                  {result.videoUrl && (
                    <video
                      src={result.videoUrl}
                      controls
                      playsInline
                      preload="metadata"
                      aria-label="拍好的视频"
                      className="mx-auto max-h-[60vh] w-full rounded bg-black"
                    />
                  )}
                  {result.status === "COMPLETED" && result.videoUrl && (
                    <div className="flex flex-wrap items-center gap-3 text-sm">
                      <span>
                        {result.duration
                          ? `实测 ${result.duration} 秒${group.targetSeconds ? " / 计划 " + group.targetSeconds + " 秒" : ""} · `
                          : ""}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => inspect(result.id)}
                      >
                        逐项核对和修
                      </Button>
                      <a
                        href={`/api/video-board-results/${encodeURIComponent(result.id)}/content?download=1`}
                        download
                        className="text-primary min-h-10 px-2 py-2 underline"
                      >
                        下载这一条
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
                      这一条没法按原样再试。{group.retryIssue}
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
                          ? "正在再试…"
                          : "按原样再试一次"}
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
                        {resuming === result.id ? "正在查…" : "查一下拍好没有"}
                      </Button>
                    )}
                  {result.status === "UNKNOWN" &&
                    result.canResume === false && (
                      <p className="text-primary text-sm">
                        没拿到任务编号，查不了。等几分钟还没有，就重拍这一段。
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
        </>
      ),
    };
  };
  const activeInput =
    activeCard && cardInput(activeCard, document.defaults.videoConfigId);
  const activeConfig = configs.find(
    ({ id }) =>
      id ===
      (activeCard?.videoConfigId ??
        document.defaults.videoConfigId ??
        defaultConfig?.id)
  );
  const stageDesk = desk && activeCard && (
    <Suspense fallback={null}>
      <StageDesk
        key={activeCard.id}
        mode={desk}
        shot={deskShot}
        card={activeCard}
        previous={document.cards[document.cards.indexOf(activeCard) - 1]}
        number={document.cards.indexOf(activeCard) + 1}
        endpoint={endpoint}
        channel={{
          muse: !!activeInput?.muse,
          startFrame:
            (activeConfig?.apiProtocol ||
              activeConfig?.provider.apiProtocol) !== "jimeng-cli",
        }}
        onMode={setDesk}
        onClose={() => setDesk(undefined)}
        onUpdate={(change) => {
          const current = documentRef.current?.cards.find(
            ({ id }) => id === activeCard.id
          );
          if (!current) return;
          const next = change(current);
          update({
            ...documentRef.current!,
            cards: documentRef.current!.cards.map((item) =>
              item.id === next.id ? next : item
            ),
          });
        }}
      />
    </Suspense>
  );
  return (
    <VideoStudio
      key={projectId}
      projectId={projectId}
      board={board}
      cards={document.cards}
      groups={groups}
      name={document.name}
      active={activeCard}
      onActivate={setFocus}
      hasModel={configs.length > 0}
      describe={(card: VideoBoardCard) =>
        cardParts(card, document.cards.indexOf(card))
      }
      saving={
        saving
          ? "正在保存…"
          : dirty
            ? autoSave && !conflict && !error
              ? "马上自动保存"
              : "还没保存"
            : "已保存"
      }
      alerts={
        <>
          {board.episodeSource?.sourceIssue && (
            <p
              role="alert"
              className="rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm"
            >
              分镜改过了，这里还是按原来的分镜拍。
              {!!board.episodeSource.changedShots?.length &&
                `变了的镜头：${board.episodeSource.changedShots.slice(0, 8).join("、")}。`}
              {board.episodeSource.evidence && (
                <a
                  className="ml-1 underline"
                  href={videoPageHref({
                    work: board.episodeSource.evidence.workspaceId,
                    episode: board.episodeSource.evidence.episode,
                  })}
                >
                  按新分镜重新准备
                </a>
              )}
            </p>
          )}
          {alerts}
          {dirty && (!autoSave || conflict || error) && (
            <Button
              disabled={saving}
              onClick={() => void save().catch(() => {})}
            >
              {saving ? "正在保存…" : "保存这些改动"}
            </Button>
          )}
          {refreshStatus && (
            <p role="status" className="text-sm">
              {refreshStatus}
            </p>
          )}
          {importPreview}
        </>
      }
      tools={{
        import: (
          <div className="space-y-2">
            {importButton}
            <p className="text-muted-foreground text-xs">
              分镜页“下载”里的 JSON 或 ZIP。读出来先给你看，同意了才加进来。
            </p>
          </div>
        ),
        jimeng: jimengTool,
        check: (
          <>
            {qualityTool}
            {reviewTool}
          </>
        ),
        blocking: blockingTool,
        voices: voicesTool,
        history: (
          <div className="space-y-3">
            <Button
              variant="outline"
              disabled={!undoDocument || saving}
              onClick={undoEdit}
            >
              撤销上一步改动
            </Button>
            {historyTool}
          </div>
        ),
        defaults: (
          <div className="space-y-3">
            <label className="block text-sm">
              名称
              <input
                aria-label="画板名称"
                className="border-border bg-card mt-1 block min-h-11 w-full rounded border p-2"
                value={document.name}
                onChange={(event) =>
                  update({ ...document, name: event.target.value })
                }
              />
            </label>
            <Settings
              value={document.defaults}
              onChange={(patch) =>
                update({
                  ...document,
                  defaults: { ...document.defaults, ...patch },
                })
              }
            />
            <p className="text-muted-foreground text-xs">
              只影响以后新加的片段，已有的在“怎么拍”里改。
            </p>
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <input
                type="checkbox"
                aria-label="自动保存"
                checked={autoSave}
                onChange={(event) => setAutoSave(event.target.checked)}
              />
              改完自动保存
            </label>
          </div>
        ),
      }}
      submitting={submitting}
      unknown={generationUnknown}
      busyCard={!!activeCard && mediaBusy.includes(activeCard.id)}
      upload={{
        message: activeCard && uploads[activeCard.id]?.message,
        error: activeCard && uploadErrors[activeCard.id],
        run: (files, sheet) => {
          if (activeCard)
            void upload(
              activeCard,
              files,
              sheet ? CHARACTER_SHEET_INTENT : undefined
            );
        },
      }}
      onEdit={onEdit}
      addClip={addCard}
      tool={tool}
      onTool={setTool}
      changeCard={(card) => {
        const source = boardRef.current;
        const linked = linkClipAssets(
          [card],
          [
            ...(source?.episodeSource?.warnings ?? []),
            ...(document.importWarnings ?? []),
          ],
          source?.assets ?? []
        );
        patchCard(card.id, linked.cards[0]);
      }}
      onError={setError}
      save={save}
      generate={generate}
      refresh={reload}
      onDesk={(mode, shot = 0) => {
        setDeskShot(shot);
        setDesk(mode);
      }}
      desk={stageDesk}
      cuts={cuts}
      onMend={(ids, locked) => {
        const current = documentRef.current!;
        const { cards, done, left, changed, kept } = mendCuts(
          current.cards,
          ids,
          locked
        );
        if (changed.length) update({ ...current, cards });
        return [
          done.length
            ? `改好了 ${done.length} 处，动的是第 ${changed.map((i) => i + 1).join("、")} 段。`
            : "这一处没能自动改好，请自己改。",
          done.length && left.length && `还有 ${left.length} 处要你来定。`,
          kept.length &&
            `第 ${kept.map((i) => i + 1).join("、")} 段的整段文字是你亲手写的，没有动，只存了站位。`,
        ]
          .filter(Boolean)
          .join("");
      }}
    />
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
        这一段拍几秒
        <input
          aria-label="这一段拍几秒"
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
              ? `会按 ${tier} 秒拍，拍出来可能差一点。`
              : "Muse 一段只能拍 4 到 30 秒，请改一下。"}
          </p>
          <p className="text-muted-foreground">
            图片、声音、参考视频加起来最多 10 样。
          </p>
        </div>
      )}
      <label className="text-sm">
        画面比例
        <select
          aria-label="画面比例"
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
        一次拍几条
        <select
          aria-label="一次拍几条"
          value={value.candidateCount ?? 1}
          onChange={(event) =>
            onChange({ candidateCount: Number(event.target.value) })
          }
          className="border-border bg-background mt-1 min-h-10 w-full rounded border p-2"
        >
          {[1, 2, 3, 4].map((count) => (
            <option key={count} value={count}>
              {count} 条{count > 1 && `，花 ${count} 份积分`}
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
          placeholder={
            selected ? `默认：${selected.provider.name}` : "选视频模型"
          }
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
        按现在的内容，会把下面这些图和文字发给模型。
      </p>
      <ol aria-label="送出图片与用途" className="space-y-2">
        {card.predecessorCardId && <li>图 1，上一段的最后一帧，当开场画面</li>}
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
              图 {reference.slot}，{reference.name}
              <span className="text-muted-foreground block">
                {reference.title ?? reference.purpose}
                {reference.inputRole === "first-frame" && "，当开场画面"}
              </span>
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
