"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ModelSelector } from "@/components/ai-models";
import { Button } from "@/components/ui/button";
import { VideoBoardVoice } from "./VideoBoardVoice";
import type { VideoBoardReference } from "@/lib/video-board-references";
import type {
  VideoBoardCard,
  VideoBoardDocument,
  VideoBoardWorkspace as Workspace,
} from "@/lib/video-board";
import {
  compileVideoBoardPrompt,
  parseVideoBoardMentions,
  allocateVideoBoardReference,
} from "@/lib/video-board-references";
import {
  VideoBoardPrompt,
  boardCandidates,
  mentionLabel,
  boardReferenceImageHref,
} from "./VideoBoardPrompt";

type Result = {
  id: string;
  status: string;
  videoUrl?: string;
  duration?: number;
  error?: string;
  canResume?: boolean;
};
type Group = {
  id: string;
  cardId: string;
  cardVersion: number;
  status: string;
  error?: string;
  results: Result[];
  compiledPrompt?: string;
  sourcePrompt?: string;
  references?: VideoBoardReference[];
};
type ApiError = Error & { status?: number; overlapClipIds?: string[] };
type OptimizationOperation = {
  cardId: string;
  original: string;
  operationId: string;
};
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
    error.overlapClipIds = data?.overlapClipIds;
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

export function VideoBoardWorkspace({ projectId }: { projectId: string }) {
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/video-board`;
  const storageKey = `video-board-draft/${projectId}`;
  const [board, setBoard] = useState<Workspace | null>(null);
  const [document, setDocument] = useState<VideoBoardDocument | null>(null);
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
  const [groups, setGroups] = useState<Group[]>([]);
  const [generationError, setGenerationError] = useState<
    Record<string, string>
  >({});
  const [submitting, setSubmitting] = useState<string[]>([]);
  const [uploads, setUploads] = useState<Record<string, string>>({});
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  const [adopting, setAdopting] = useState<string | null>(null);
  const [resuming, setResuming] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const retryOperations = useRef(new Map<string, string>());
  const [downloading, setDownloading] = useState(false);
  const [chosenResults, setChosenResults] = useState<Record<string, string>>(
    {}
  );
  const adoptionOperations = useRef(
    new Map<
      string,
      {
        operationId: string;
        resultId: string;
        expectedTimelineVersion: number;
        overlap?: "replace" | "append";
      }
    >()
  );
  const [overlap, setOverlap] = useState<{
    resultId: string;
    clipIds: string[];
  } | null>(null);
  const [generationUnknown, setGenerationUnknown] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [importing, setImporting] = useState(false);
  const [importCandidates, setImportCandidates] = useState<Array<{
    id: string;
    description: string;
    duration: number;
    order: number;
  }> | null>(null);
  const [matching, setMatching] = useState(false);
  const [matchCandidates, setMatchCandidates] = useState<{
    document: VideoBoardDocument;
    count: number;
  } | null>(null);
  const [structure, setStructure] = useState<{
    cardId: string;
    original: string;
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
        references: card.references,
        configId: optimizationConfig,
        instruction: optimizationInstruction,
        operationId: operation.operationId,
      });
      setStructure({
        cardId: card.id,
        original: card.prompt,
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
  const refreshGroups = useCallback(async () => {
    const data = await api<{ groups: Group[] }>(`${endpoint}/generate`);
    if (mounted.current) {
      setGroups(data.groups ?? []);
      setGenerationUnknown((previous) =>
        previous.filter(
          (cardId) =>
            !data.groups?.some(
              (group) =>
                group.cardId === cardId &&
                group.cardVersion === boardRef.current?.version
            )
        )
      );
    }
    return data.groups ?? [];
  }, [endpoint]);
  useEffect(() => {
    let current = true;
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
  }, [endpoint, refreshGroups, storageKey]);
  useEffect(() => {
    if (document && board && dirty)
      localWrite(storageKey, { version: board.version, document });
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
  function addCards() {
    if (!document) return;
    const cards = Array.from(
      { length: Math.max(1, Math.min(20, quantity)) },
      (_, index) => ({
        id: uid(),
        title: `生成卡 ${document.cards.length + index + 1}`,
        prompt: "",
        references: [],
        sourceSceneIds: [],
        ...document.defaults,
      })
    );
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
    if (document)
      update({
        ...document,
        cards: [
          ...document.cards,
          {
            ...structuredClone(card),
            id: uid(),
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
    update({
      ...document,
      cards: document.cards.filter((item) => item.id !== card.id),
    });
    setSelected(selected.filter((id) => id !== card.id));
  }
  async function prepareImport() {
    setImporting(true);
    setError("");
    try {
      const project = await api<{
        scenes: Array<{
          id: string;
          description: string;
          duration: number;
          order: number;
        }>;
      }>(`/api/projects/${encodeURIComponent(projectId)}`);
      setImportCandidates(project.scenes ?? []);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setImporting(false);
    }
  }
  function applyImport() {
    if (!document || !importCandidates) return;
    const existing = new Set(
      document.cards.flatMap((card) => card.sourceSceneIds)
    );
    const additions = importCandidates
      .filter((scene) => !existing.has(scene.id))
      .map((scene) => ({
        id: uid(),
        title: `分镜 ${scene.order + 1}`,
        prompt: scene.description,
        references: [],
        ...document.defaults,
        duration: scene.duration || document.defaults.duration,
        sourceSceneIds: [scene.id],
      }));
    update({ ...document, cards: [...document.cards, ...additions] });
    setImportCandidates(null);
    setNotice(
      `已导入 ${additions.length} 张来源卡，现有卡片与原分镜保持原样，请保存。`
    );
  }
  function prepareMatch() {
    if (!document || !board) return;
    setMatching(true);
    setError("");
    try {
      let count = 0;
      const candidates = boardCandidates(board.assets);
      const cards = document.cards.map((card) => {
        let references = [...card.references];
        for (const mention of parseVideoBoardMentions(
          card.prompt,
          card.references
        ).unresolved) {
          const name = mention.alias
            .replace(/^[@＠](?:使用)?/u, "")
            .replace(/的声音(?:-\d+)?$/u, "")
            .replace(/-\d+$/u, "");
          const hits = candidates.filter(
            (candidate) =>
              candidate.type === mention.type && candidate.name === name
          );
          if (
            hits.length !== 1 ||
            references.some((reference) => reference.alias === mention.alias)
          )
            continue;
          const reference = allocateVideoBoardReference(references, hits[0]);
          references = [...references, { ...reference, alias: mention.alias }];
          count++;
        }
        return { ...card, references };
      });
      setMatchCandidates({ document: { ...document, cards }, count });
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setMatching(false);
    }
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
  async function generate(cardIds: string[]) {
    if (!cardIds.length) return;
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
        if (!card.videoConfigId)
          throw new Error(`请为“${card.title}”选择视频模型。`);
      }
      const body = JSON.stringify({
        expectedVersion: current.version,
        cardIds,
      });
      if (generationOperation.current?.body !== body)
        generationOperation.current = { body, id: uid() };
      submitted = true;
      await api(`${endpoint}/generate`, {
        operationId: generationOperation.current.id,
        expectedVersion: current.version,
        cardIds,
      });
      generationOperation.current = null;
      setGenerationUnknown([]);
      await refreshGroups();
      setNotice(`已提交 ${cardIds.length} 张卡片，后台正在生成。`);
    } catch (cause) {
      const failure = cause as ApiError;
      setGenerationError(
        Object.fromEntries(cardIds.map((id) => [id, failure.message]))
      );
      if (submitted && !failure.status) {
        setGenerationUnknown(cardIds);
        void refreshGroups().catch(() => {});
      }
    } finally {
      setSubmitting([]);
    }
  }
  async function upload(card: VideoBoardCard, files: FileList | File[] | null) {
    if (!files?.length) return;
    const messages: string[] = [];
    setUploadErrors((previous) => ({ ...previous, [card.id]: "" }));
    for (const file of Array.from(files)) {
      setUploads((previous) => ({
        ...previous,
        [card.id]: `正在上传 ${file.name}…`,
      }));
      try {
        const body = new FormData();
        body.set("file", file);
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
    setUploads((previous) => ({ ...previous, [card.id]: "" }));
    setNotice(messages.join("；"));
  }
  async function adopt(resultId: string, choice?: "replace" | "append") {
    setAdopting(resultId);
    setError("");
    const key = `${resultId}:${choice ?? "check"}`;
    try {
      let request = adoptionOperations.current.get(key);
      if (!request) {
        const timeline = await api<{ timeline: { version: number } }>(
          `/api/projects/${encodeURIComponent(projectId)}/video-edit`
        );
        request = {
          operationId: uid(),
          resultId,
          expectedTimelineVersion: timeline.timeline.version,
          ...(choice ? { overlap: choice } : {}),
        };
        adoptionOperations.current.set(key, request);
      }
      await api(`${endpoint}/adopt`, request);
      adoptionOperations.current.delete(key);
      setOverlap(null);
      setNotice("已加入视频编辑，卡片重新生成不会自动替换已采用片段。");
    } catch (cause) {
      const failure = cause as ApiError;
      if (failure.status) adoptionOperations.current.delete(key);
      if (failure.overlapClipIds?.length)
        setOverlap({ resultId, clipIds: failure.overlapClipIds });
      else setError(failure.message);
    } finally {
      setAdopting(null);
    }
  }
  async function downloadSelected() {
    const current = documentRef.current;
    if (!current) return;
    setDownloading(true);
    setError("");
    try {
      const timeline = await api<{
        timeline: { clips: Array<{ cardId?: string; resultId?: string }> };
      }>(`/api/projects/${encodeURIComponent(projectId)}/video-edit`);
      const selectedCards = current.cards.filter((card) =>
        selected.includes(card.id)
      );
      const resultIds = selectedCards.map(
        (card) =>
          chosenResults[card.id] ??
          timeline.timeline.clips.find((clip) => clip.cardId === card.id)
            ?.resultId
      );
      if (resultIds.some((id) => !id)) {
        setError(
          "所选卡片尚未采用结果，请在每张卡片的完成结果上选择“选为批量下载版本”。"
        );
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
        <p role="status">正在读取画板与素材…</p>
      </section>
    );
  if (!document || !board)
    return (
      <section className="space-y-3 p-6">
        <p role="alert">{error || "画板未能读取，请重试。"}</p>
        <Button onClick={() => location.reload()}>重新读取画板</Button>
      </section>
    );
  const candidates = boardCandidates(board.assets);
  const selection = document.cards.filter((card) => selected.includes(card.id));
  return (
    <section
      aria-label="视频画板"
      className="bg-background text-foreground min-h-screen min-w-0"
    >
      <header className="border-border space-y-4 border-b p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-primary text-sm">
              完整提示词 · 具体资产 · 多卡生成
            </p>
            <h1 className="mt-1 text-2xl font-semibold">视频生成画板</h1>
          </div>
          <Link
            href={`/editor/${encodeURIComponent(projectId)}/video-edit`}
            className="text-primary min-h-10 rounded px-3 py-2 underline"
          >
            打开视频编辑
          </Link>
          <Link
            href={`/editor/${encodeURIComponent(projectId)}?workspace=shots`}
            className="text-primary min-h-10 px-3 py-2 text-sm underline"
          >
            打开原逐镜工作台
          </Link>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="min-w-0 basis-full text-sm sm:flex-1 sm:basis-auto">
            画板名称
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
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="flex min-h-10 items-center gap-2">
            <input
              type="checkbox"
              aria-label="自动保存"
              checked={autoSave}
              onChange={(event) => setAutoSave(event.target.checked)}
            />
            自动保存
          </label>
          <p role="status" className="text-muted-foreground self-center">
            {saving
              ? "正在保存到服务器…"
              : dirty
                ? "有未保存修改，已在本机暂存"
                : `已保存 · 版本 ${board.version}`}
          </p>
        </div>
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
      <div className="grid min-w-0 gap-5 p-3 sm:p-6 xl:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="space-y-4 xl:sticky xl:top-4 xl:self-start">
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
            <h2 className="font-semibold">
              画板卡片 · {document.cards.length}
            </h2>
            <div className="flex gap-2">
              <input
                aria-label="新增卡片数量"
                type="number"
                min={1}
                max={20}
                value={quantity}
                onChange={(event) =>
                  setQuantity(Number(event.target.value) || 1)
                }
                className="bg-background min-h-10 w-16 rounded border p-2"
              />
              <Button className="min-h-10 flex-1" onClick={addCards}>
                添加空白卡片
              </Button>
            </div>
            {document.cards.map((card, index) => (
              <a
                key={card.id}
                href={`#video-card-${card.id}`}
                className="hover:bg-secondary block rounded p-2 text-sm"
              >
                {index + 1}. {card.title}
              </a>
            ))}
            <Button
              variant="outline"
              className="w-full"
              disabled={importing}
              onClick={() => void prepareImport()}
            >
              {importing ? "正在读取分镜来源…" : "导入当前项目分镜"}
            </Button>
            <Button
              variant="outline"
              className="w-full"
              disabled={matching}
              onClick={prepareMatch}
            >
              {matching ? "正在匹配正文标记…" : "匹配全部卡片资产"}
            </Button>
            <Link
              className="text-primary inline-block min-h-10 py-2 text-sm underline"
              href={`/assets/project/${encodeURIComponent(projectId)}`}
            >
              管理项目资产和音色
            </Link>
          </section>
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
        <main className="min-w-0 space-y-5">
          <section
            aria-label="批量操作"
            className="border-border bg-card flex flex-wrap items-center gap-3 rounded-xl border p-4"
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
            <Button
              variant="outline"
              disabled={!selection.length || !!submitting.length}
              onClick={() => {
                if (
                  window.confirm(
                    `保存当前画板并提交所选 ${selection.length} 张卡片？每个候选按实际通道计费。`
                  )
                )
                  void generate(selection.map((card) => card.id));
              }}
            >
              {submitting.length > 1 ? "正在提交所选卡片…" : "生成所选卡片"}
            </Button>
            <Button
              variant="outline"
              disabled={!selection.length || downloading}
              onClick={() => void downloadSelected()}
            >
              {downloading ? "正在打包所选结果…" : "下载所选卡片结果"}
            </Button>
          </section>
          {importCandidates && (
            <section
              aria-label="分镜导入预览"
              className="border-primary/40 bg-card space-y-3 rounded-xl border p-4"
            >
              <h2 className="font-medium">分镜来源导入预览</h2>
              <p className="text-sm">
                读取到 {importCandidates.length}{" "}
                个分镜。已作为来源导入的镜头跳过；不会修改原分镜。
              </p>
              <ol className="max-h-60 space-y-2 overflow-y-auto">
                {importCandidates.map((scene) => (
                  <li key={scene.id} className="text-muted-foreground text-sm">
                    分镜 {scene.order + 1} · {scene.duration} 秒 ·{" "}
                    {scene.description.slice(0, 100)}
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
          {matchCandidates && (
            <section
              aria-label="资产匹配预览"
              className="border-primary/40 bg-card space-y-3 rounded-xl border p-4"
            >
              <h2 className="font-medium">资产匹配候选</h2>
              <p className="text-sm">
                找到 {matchCandidates.count}{" "}
                个唯一同名素材。多图或同名歧义保留待选；采用后才写入当前草稿。
              </p>
              <div className="flex gap-2">
                <Button
                  disabled={!matchCandidates.count}
                  onClick={() => {
                    update(matchCandidates.document);
                    setMatchCandidates(null);
                    setNotice("已采用匹配候选，请核对实际素材并保存。");
                  }}
                >
                  采用这些匹配
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setMatchCandidates(null)}
                >
                  保留原引用
                </Button>
              </div>
            </section>
          )}
          {!document.cards.length && (
            <div className="border-border bg-card space-y-3 rounded-xl border p-8 text-center">
              <h2 className="text-lg font-medium">从一张完整提示词开始</h2>
              <p className="text-muted-foreground text-sm">
                添加空白卡片后粘贴多镜正文，用 @ 选择实际素材。
              </p>
              <Button onClick={addCards}>添加第一张卡片</Button>
            </div>
          )}
          {document.cards.map((card, index) => {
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
                className="border-border bg-card min-w-0 space-y-4 rounded-xl border p-4 sm:p-5"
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
                <VideoBoardPrompt
                  projectId={projectId}
                  prompt={card.prompt}
                  references={card.references}
                  candidates={candidates}
                  onChange={(prompt, references) =>
                    patchCard(card.id, { prompt, references })
                  }
                />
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
                      {uploads[card.id] || "上传参考图片"}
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
                        <img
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
                          {reference.type === "voice" ? "角色音色" : "图片参考"}{" "}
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
                      尚未添加参考素材，可用 @ 关联项目资产或上传图片。
                    </p>
                  )}
                  {uploadErrors[card.id] && (
                    <p role="alert" className="text-destructive text-sm">
                      {uploadErrors[card.id]}
                    </p>
                  )}
                </section>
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
                    <div className="flex gap-2">
                      <Button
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
                    <Settings
                      value={card}
                      onChange={(patch) => patchCard(card.id, patch)}
                    />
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
                          .filter((reference) => reference.type === "image")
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
                      空间锚点、初始站位与结束状态直接保存在上方完整正文。下方按正文镜头顺序查看故事版，不自动改写。
                    </p>
                    <ol className="space-y-2">
                      {card.prompt
                        .split(/(?=镜头[一二三四五六七八九十\d]+[：:])/u)
                        .filter((part) => /^镜头/u.test(part))
                        .map((part, shotIndex) => (
                          <li
                            key={shotIndex}
                            className="bg-background rounded p-3 text-sm leading-6 break-words whitespace-pre-wrap"
                          >
                            {part}
                          </li>
                        ))}
                    </ol>
                  </div>
                </details>
                <details className="border-border rounded-lg border p-3">
                  <summary className="cursor-pointer text-sm">
                    查看本地请求草稿预览
                  </summary>
                  <RequestPreview card={card} projectId={projectId} />
                </details>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    className="min-h-11"
                    disabled={isRunning || isSubmitting || saving || unknown}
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
                    {group.compiledPrompt && (
                      <details className="border-border rounded border p-3">
                        <summary className="cursor-pointer text-sm">
                          查看本次提交提示词快照
                        </summary>
                        <p className="text-muted-foreground mt-2 text-xs">
                          当前卡片编辑不会改变此历史输入。音色不随画面请求发送。
                        </p>
                        <pre className="bg-background mt-2 max-h-80 overflow-auto rounded p-3 text-sm break-words whitespace-pre-wrap">
                          {group.compiledPrompt}
                        </pre>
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
                                ? `${result.duration} 秒 · `
                                : ""}
                              待成片复核
                            </span>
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
                            <Button
                              variant="outline"
                              disabled={adopting !== null}
                              onClick={() => void adopt(result.id)}
                            >
                              {adopting === result.id
                                ? "正在加入视频编辑…"
                                : "采用并加入视频编辑"}
                            </Button>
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
                        {result.status === "FAILED" && (
                          <Button
                            variant="outline"
                            disabled={
                              retrying !== null || isRunning || isSubmitting
                            }
                            onClick={() => {
                              if (
                                !window.confirm(
                                  "仅重试这个明确失败的候选，沿用其原始输入快照并按实际通道计费。继续？"
                                )
                              )
                                return;
                              setRetrying(result.id);
                              setError("");
                              const operationId =
                                retryOperations.current.get(result.id) ?? uid();
                              retryOperations.current.set(
                                result.id,
                                operationId
                              );
                              void api(endpoint + "/generate", {
                                action: "retry",
                                resultId: result.id,
                                operationId,
                              })
                                .then(() => {
                                  retryOperations.current.delete(result.id);
                                  return refreshGroups();
                                })
                                .catch((cause: ApiError) => {
                                  if (cause.status)
                                    retryOperations.current.delete(result.id);
                                  setError(cause.message);
                                  void refreshGroups().catch(() => {});
                                })
                                .finally(() => setRetrying(null));
                            }}
                          >
                            {retrying === result.id
                              ? "正在重试这个候选…"
                              : "重试这个失败候选"}
                          </Button>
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
                              尚未取得供应商任务
                              ID，请先到原通道人工核对，不可自动重新下单。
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
      {overlap && (
        <section
          role="dialog"
          aria-modal="true"
          aria-label="处理剪辑重叠"
          className="bg-background/95 fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div className="border-border bg-card w-full max-w-lg space-y-4 rounded-xl border p-5">
            <h2 className="text-lg font-semibold">来源分镜已有采用片段</h2>
            <p className="text-sm">
              本结果与 {overlap.clipIds.length}{" "}
              个已采用片段重叠。选择替换这些片段，或明确作为独立重复片段加入。
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={adopting !== null}
                onClick={() => void adopt(overlap.resultId, "replace")}
              >
                替换列出的片段
              </Button>
              <Button
                variant="outline"
                disabled={adopting !== null}
                onClick={() => void adopt(overlap.resultId, "append")}
              >
                作为独立片段加入
              </Button>
              <Button variant="ghost" onClick={() => setOverlap(null)}>
                返回画板
              </Button>
            </div>
          </div>
        </section>
      )}
    </section>
  );
}
function Settings({
  value,
  onChange,
}: {
  value: {
    duration: number;
    aspectRatio: "9:16" | "16:9" | "1:1";
    candidateCount?: number;
    videoConfigId?: string;
  };
  onChange: (patch: {
    duration?: number;
    aspectRatio?: "9:16" | "16:9" | "1:1";
    candidateCount?: number;
    videoConfigId?: string;
  }) => void;
}) {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-3 xl:grid-cols-1">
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
      <label className="text-sm">
        画幅
        <select
          aria-label="画幅"
          value={value.aspectRatio}
          onChange={(event) =>
            onChange({
              aspectRatio: event.target.value as "9:16" | "16:9" | "1:1",
            })
          }
          className="border-border bg-background mt-1 min-h-10 w-full rounded border p-2"
        >
          <option>9:16</option>
          <option>16:9</option>
          <option>1:1</option>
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
          value={value.videoConfigId}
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
}: {
  card: VideoBoardCard;
  projectId: string;
}) {
  let result: ReturnType<typeof compileVideoBoardPrompt> | undefined;
  let error = "";
  try {
    result = compileVideoBoardPrompt(card.prompt, card.references, {
      startImageReferenceId: card.startImageReferenceId,
      slotOffset: card.predecessorCardId ? 1 : 0,
    });
  } catch (cause) {
    error = (cause as Error).message;
  }
  if (!result)
    return <p className="text-muted-foreground mt-3 text-sm">{error}</p>;
  return (
    <div className="mt-3 space-y-2 text-sm">
      <p className="text-muted-foreground">
        这是当前草稿预览，源正文不会被改写。前卡尾帧若启用将占图1；实际提交版本见生成历史，通道支持由服务端再次校验。
      </p>
      <ol aria-label="送出图片与用途" className="space-y-2">
        {card.predecessorCardId && <li>图1 · 前卡实际尾帧 · 本卡起始画面</li>}
        {result.referenceManifest.map((reference) => (
          <li
            key={reference.referenceId}
            className="flex min-w-0 items-start gap-3 rounded border p-2"
          >
            {reference.mediaId && (
              <img
                src={boardReferenceImageHref(projectId, reference.mediaId)}
                alt={`${reference.name} · ${reference.purpose}`}
                className="h-20 w-20 shrink-0 rounded object-contain"
              />
            )}
            <span className="min-w-0 break-words">
              图{reference.slot} · {reference.name}
              <span className="text-muted-foreground block">
                {reference.purpose} ·{" "}
                {reference.inputRole === "first-frame"
                  ? "本卡起始画面"
                  : "外观或空间参考"}
              </span>
            </span>
          </li>
        ))}
      </ol>
      <pre className="bg-background max-h-96 overflow-auto rounded p-3 font-sans leading-6 break-words whitespace-pre-wrap">
        {result.submissionPrompt}
      </pre>
    </div>
  );
}
