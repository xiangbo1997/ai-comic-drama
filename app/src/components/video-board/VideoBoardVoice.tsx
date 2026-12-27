"use client";
import { useEffect, useRef, useState } from "react";
import { ModelSelector } from "@/components/ai-models";
import { Button } from "@/components/ui/button";
import type { VideoBoardReference } from "@/lib/video-board-references";
import { boardDialogueLines, type VoiceLineDraft } from "./dialogue";
type VoiceJob = {
  id: string;
  status: string;
  error?: string;
  resultId?: string;
  sourceResultId?: string;
  input?: { resultId?: string };
};
const pending = (status: string) =>
  ["QUEUED", "PENDING", "PROCESSING", "RUNNING"].includes(status);
export function VideoBoardVoice({
  projectId,
  resultId,
  sourcePrompt,
  voiceRows,
  references,
}: {
  projectId: string;
  resultId: string;
  sourcePrompt: string;
  voiceRows?: {
    speakerId?: string;
    startMs: number;
    voiceRefId?: string | null;
  }[];
  references: VideoBoardReference[];
}) {
  const endpoint = `/api/projects/${encodeURIComponent(projectId)}/video-board/voice`;
  const storageKey = `video-board-voice/${projectId}/${resultId}`;
  const [lines, setLines] = useState<VoiceLineDraft[]>(() =>
    boardDialogueLines(sourcePrompt, references).map((line, i) => {
      const row = voiceRows?.[i];
      if (!row) return line;
      const candidates = references.filter(
        (ref) =>
          ref.type === "voice" &&
          !!row.speakerId &&
          ref.assetId === row.speakerId &&
          (!row.voiceRefId ||
            ref.id === row.voiceRefId ||
            ref.voiceId === row.voiceRefId)
      );
      return {
        ...line,
        startMs: row.startMs,
        referenceId: candidates.length === 1 ? candidates[0].id : "",
      };
    })
  );
  const [config, setConfig] = useState<string>();
  const [mix, setMix] = useState(!voiceRows?.length);
  const [jobs, setJobs] = useState<VoiceJob[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [loadingJobs, setLoadingJobs] = useState(true);
  const [jobsReadFailed, setJobsReadFailed] = useState(false);
  const operation = useRef<{ body: string; id: string } | null>(null);
  const loaded = useRef(false);
  const voices = references.filter((reference) => reference.type === "voice");
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const draft = JSON.parse(localStorage.getItem(storageKey) ?? "null");
        if (Array.isArray(draft?.lines)) {
          setLines(draft.lines);
          setConfig(draft.config);
          setMix(draft.mix ?? true);
          operation.current = draft.operation ?? null;
          setUnknown(Boolean(draft.operation));
        }
      } catch {
        /* 本机存储不可用时仍保留页面输入。 */
      }
      loaded.current = true;
    }, 0);
    return () => clearTimeout(timer);
  }, [storageKey]);
  useEffect(() => {
    if (loaded.current)
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ lines, config, mix, operation: operation.current })
        );
      } catch {
        /* 本机存储不可用。 */
      }
  }, [lines, config, mix, storageKey]);
  useEffect(() => {
    let current = true;
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "读取配音任务失败");
        if (current) {
          setJobsReadFailed(false);
          setJobs(
            (body.jobs ?? []).filter(
              (job: VoiceJob) =>
                job.sourceResultId === resultId ||
                job.input?.resultId === resultId
            )
          );
        }
      } catch (cause) {
        if (current) {
          setJobsReadFailed(true);
          setError((cause as Error).message);
        }
      } finally {
        if (current) setLoadingJobs(false);
      }
    }
    void load();
    const timer = setInterval(() => void load(), 2500);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [endpoint, resultId]);
  const running = jobs.some((job) => pending(job.status));
  const unresolved = jobs.some((job) => job.status === "UNKNOWN");
  async function submit() {
    setSubmitting(true);
    setError("");
    try {
      const selected = lines.filter((line) => line.enabled);
      if (!selected.length) throw new Error("请至少选择一句需要配音的对白。");
      if (selected.some((line) => !line.referenceId))
        throw new Error(
          "请为每句选中的对白明确选择该角色的音色；未关联角色请先回正文添加音色引用。"
        );
      const payload = {
        resultId,
        ttsConfigId: config,
        lines: selected.map(({ start, end, startMs, referenceId }) => ({
          start,
          end,
          startMs,
          referenceId,
        })),
        mixOriginalAudio: mix,
      };
      const body = JSON.stringify(payload);
      if (operation.current?.body !== body)
        operation.current = { body, id: crypto.randomUUID() };
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ lines, config, mix, operation: operation.current })
        );
      } catch {
        /* 原操作仍在内存中。 */
      }
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, operationId: operation.current.id }),
      });
      const data = await response.json();
      if (!response.ok)
        throw Object.assign(new Error(data.error || "配音提交失败"), {
          status: response.status,
        });
      setUnknown(false);
      if (data.job)
        setJobs((previous) => [
          data.job,
          ...previous.filter((job) => job.id !== data.job.id),
        ]);
      operation.current = null;
      try {
        localStorage.setItem(
          storageKey,
          JSON.stringify({ lines, config, mix, operation: null })
        );
      } catch {
        /* 服务端已接收，以后台任务为准。 */
      }
    } catch (cause) {
      setError((cause as Error).message);
      if (!(cause as { status?: number }).status && operation.current)
        setUnknown(true);
    } finally {
      setSubmitting(false);
    }
  }
  function patchLine(index: number, patch: Partial<VoiceLineDraft>) {
    setLines((previous) =>
      previous.map((line, i) => (i === index ? { ...line, ...patch } : line))
    );
  }
  return (
    <details
      id={"voice-" + resultId}
      className="border-border rounded border p-3"
    >
      <summary className="cursor-pointer text-sm font-medium">
        多角色配音并合成
      </summary>
      <p className="text-muted-foreground mt-3 text-xs">
        对白来自这个结果的原始提示词。逐句核对说话人与音色，设置在视频内的开始秒数，不会自动把一个角色的声音给其他人物。
      </p>
      <div className="mt-3 space-y-3">
        <fieldset
          disabled={
            submitting ||
            running ||
            unknown ||
            unresolved ||
            loadingJobs ||
            jobsReadFailed
          }
          className="space-y-3 disabled:opacity-70"
        >
          <ModelSelector
            category="TTS"
            value={config}
            onChange={(id) => setConfig(id)}
            placeholder="选择配音通道"
          />
          {lines.map((line, index) => (
            <div key={line.id} className="bg-background space-y-2 rounded p-3">
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={line.enabled}
                  onChange={(event) =>
                    patchLine(index, { enabled: event.target.checked })
                  }
                />
                {line.speaker}
              </label>
              <p className="text-sm leading-6 break-words whitespace-pre-wrap">
                {line.text}
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-xs">
                  本句音色
                  <select
                    aria-label={`第${index + 1}句音色`}
                    value={line.referenceId}
                    onChange={(event) =>
                      patchLine(index, { referenceId: event.target.value })
                    }
                    className="bg-card mt-1 min-h-10 w-full rounded border p-2"
                  >
                    <option value="">请选择这个角色的音色</option>
                    {voices.map((voice) => (
                      <option key={voice.id} value={voice.id}>
                        {voice.alias} · {voice.provider}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  开始秒数
                  <input
                    aria-label={`第${index + 1}句开始秒数`}
                    type="number"
                    min={0}
                    step={0.1}
                    value={line.startMs / 1000}
                    onChange={(event) =>
                      patchLine(index, {
                        startMs: Math.max(
                          0,
                          Math.round(Number(event.target.value) * 1000)
                        ),
                      })
                    }
                    className="bg-card mt-1 min-h-10 w-full rounded border p-2"
                  />
                </label>
              </div>
              {!line.referenceId && (
                <p className="text-primary text-xs">
                  本句尚未选择音色。列表没有该角色时，请在正文用 @
                  关联音色并生成新输入版本。
                </p>
              )}
            </div>
          ))}
          {!lines.length && (
            <p className="text-muted-foreground text-sm">
              未识别到“台词（说话人）：正文”或“旁白：正文”，请回正文按该格式编辑后重新生成。
            </p>
          )}
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={mix}
              onChange={(event) => setMix(event.target.checked)}
            />
            保留原视频声音并混合配音
          </label>
        </fieldset>
        <Button
          disabled={
            submitting || running || unresolved || loadingJobs || jobsReadFailed
          }
          onClick={() => void submit()}
        >
          {loadingJobs
            ? "正在读取配音任务…"
            : jobsReadFailed
              ? "配音任务读取失败，正在重试…"
              : unresolved
                ? "配音提交待核对原通道"
                : submitting
                  ? "正在提交配音合成…"
                  : running
                    ? "正在配音并合成…"
                    : unknown
                      ? "按原操作核对配音提交"
                      : "生成配音并合成这个视频"}
        </Button>
        {unknown && (
          <p role="status" className="text-primary text-sm">
            提交结果待核对，再次点击将重放原操作，不新建重复任务。
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {jobs.map((job) => (
          <div
            key={job.id}
            className="border-border space-y-2 rounded border p-3 text-sm"
          >
            <p role="status">
              {pending(job.status)
                ? "正在配音并合成，刷新后继续显示任务状态。"
                : job.status === "COMPLETED"
                  ? "配音合成完成，待成片复核。"
                  : job.status === "FAILED"
                    ? "配音合成失败，输入已保留，可调整后重试。"
                    : job.status === "UNKNOWN"
                      ? "配音提交结果待核对，请核对原通道，勿重复下单。"
                      : job.status}
            </p>
            {job.error && (
              <p role="alert" className="text-destructive">
                {job.error}
              </p>
            )}
            {job.status === "COMPLETED" && job.resultId && (
              <>
                <video
                  aria-label="配音合成视频"
                  src={`/api/video-board-results/${encodeURIComponent(job.resultId)}/content`}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-[60vh] w-full rounded bg-black"
                />
                <a
                  href={`/api/video-board-results/${encodeURIComponent(job.resultId)}/content?download=1`}
                  download
                  className="text-primary inline-block min-h-10 py-2 underline"
                >
                  下载配音合成结果
                </a>
              </>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}
