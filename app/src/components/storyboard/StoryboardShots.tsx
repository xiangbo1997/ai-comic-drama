"use client";

import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { framesOf } from "@/lib/storyboard-edit";
import {
  beatSummary,
  DRAFT_NOTES,
  storyboardTime,
  timedShotDirectionVisual,
  type SourceEpisode,
  type TimedEpisode,
  type TimedShot,
} from "@/lib/timed-storyboard";
import type { ShotEdit, StoryboardIssue } from "@/lib/timed-storyboard-editing";
import type { ScreenplayStoryboardReferences } from "@/services/screenplay/storyboard-references";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import { StoryboardShotForm } from "./StoryboardShotForm";
import { TimedSegmentPrompt } from "./StoryboardPromptPreview";

const seconds = (ms: number) => `${Number((ms / 1000).toFixed(1))} 秒`;
const cameraText = (camera: string) =>
  camera === "static" ? "固定机位" : camera;

/** 按规则拆的占位说明不是内容，不给作者看。 */
const drafts = new Set<string>(Object.values(DRAFT_NOTES));
const written = (text?: string) =>
  text && drafts.has(text) ? undefined : text;

function Row({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words whitespace-pre-wrap">{children}</dd>
    </div>
  );
}

type SceneEntries = ScreenplayStoryboardReferences[number]["entries"];

/** 缺图的素材每场只说一次，不在每段里重复。 */
function MissingAssets({ entries }: { entries?: SceneEntries }) {
  const byIssue = new Map<string, string[]>();
  for (const entry of entries ?? [])
    if ("issue" in entry && entry.issue)
      byIssue.set(entry.issue, [
        ...(byIssue.get(entry.issue) ?? []),
        entry.name,
      ]);
  return [...byIssue].map(([issue, names]) => (
    <p
      key={issue}
      className="text-xs break-words text-amber-700 dark:text-amber-300"
    >
      {issue === "缺素材" ? "还没有图" : issue}：{names.join("、")}
    </p>
  ));
}

/** 一集的镜头卡。先给画面、谁说什么、几秒，拍法和依据收起来。 */
export function StoryboardShots({
  board,
  references,
  episode,
  issues,
  editingShot,
  editableDialogue,
  scriptHref,
  busy,
  onEdit,
  onSave,
  onReview,
  promptVersion,
  promptBlocked,
  modelId,
  modelConfigId,
  picker,
}: {
  picker?: { picked: string[]; choose: (ids: string[]) => void };
  references?: ScreenplayStoryboardReferences;
  promptVersion: number;
  promptBlocked?: string;
  modelId: string;
  modelConfigId: string;
  board: TimedEpisode;
  episode?: SourceEpisode;
  issues: StoryboardIssue[];
  editingShot: string | null;
  editableDialogue: boolean;
  scriptHref?: string;
  busy: boolean;
  onEdit: (shotId: string | null) => void;
  onSave: (shot: TimedShot, edit: ShotEdit) => void;
  onReview: (sceneId: string) => void;
}) {
  const lines = new Map(
    episode?.scenes.flatMap((scene) =>
      scene.lines.map((line) => [line.line, line] as const)
    )
  );
  const overflow = new Set(
    issues.flatMap((issue) => (issue.kind === "speech" ? [issue.shotId] : []))
  );
  const frames = new Map(
    framesOf(board).map((frame) => [frame.shot.id, frame] as const)
  );
  const original = (shot: TimedShot) =>
    [
      ...new Set([
        shot.sourceLine,
        ...(shot.actionRefs?.map((ref) => ref.line) ?? []),
      ]),
    ].flatMap((line) => {
      const entry = line && lines.get(line);
      return entry
        ? [
            `第 ${entry.line} 行 · ${entry.speaker ? entry.speaker + "：" : ""}${entry.text}`,
          ]
        : [];
    });
  return (
    <div className="space-y-8">
      {board.scenes.map((scene, sceneIndex) => (
        <section
          key={scene.id}
          id={`timed-${scene.id}`}
          tabIndex={-1}
          className="scroll-mt-24 space-y-4"
          aria-label={`第 ${sceneIndex + 1} 场`}
        >
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="min-w-0 flex-1 text-base font-semibold break-words">
                第 {sceneIndex + 1} 场 · {scene.location || "地点没写"}
              </h3>
              {picker && (
                <button
                  type="button"
                  className={button}
                  onClick={() =>
                    picker.choose(
                      scene.segments.flatMap((g) => g.shots.map((s) => s.id))
                    )
                  }
                >
                  选这一场给导演改
                </button>
              )}
            </div>
            <p className="text-muted-foreground text-sm break-words">
              {scene.characters.join("、") || "没写出场人物"}
              {!!scene.props.length && ` ｜ 道具 ${scene.props.join("、")}`}
            </p>
            {scene.reviewAfterEdit && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>改过的镜头和前后能接上吗？</span>
                <button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => onReview(scene.id)}
                >
                  看过了，能接上
                </button>
              </div>
            )}
            <MissingAssets
              entries={
                references?.find(({ sceneId }) => sceneId === scene.id)?.entries
              }
            />
            <details className="text-xs">
              <summary className="text-muted-foreground cursor-pointer py-1">
                这一场的站位和空间
              </summary>
              <dl className="mt-1 space-y-1">
                <Row label="空间">{written(scene.anchor)}</Row>
                <Row label="开场站位">{written(scene.opening)}</Row>
                <Row label="左右关系">{scene.axis}</Row>
                <Row label="时间安排">{scene.timingRationale}</Row>
              </dl>
            </details>
          </div>
          {scene.segments.map((segment, segmentIndex) => {
            const pictured = new Set(
              segment.shots.flatMap(
                (shot) =>
                  shot.direction?.characters.map(({ name }) => name) ?? []
              )
            );
            const entries = references
              ?.find(({ sceneId }) => sceneId === scene.id)
              ?.entries.filter((entry) => "mediaId" in entry)
              .filter(
                (entry) =>
                  entry.kind !== "character" ||
                  pictured.size === 0 ||
                  pictured.has(entry.name)
              );
            return (
              <div
                className="border-border overflow-hidden rounded-xl border"
                key={segment.id}
              >
                <div className="bg-muted/40 space-y-1 px-3 py-2 text-xs sm:px-4">
                  <h4 className="font-medium">
                    第 {segmentIndex + 1} 段，连着拍{" "}
                    {seconds(segment.endMs - segment.startMs)}
                  </h4>
                  {!!entries?.length && (
                    <ul
                      className="flex flex-wrap gap-x-3 gap-y-1"
                      aria-label="本段素材参考"
                    >
                      {entries.map((entry) => (
                        <li key={`${entry.kind}-${entry.name}`}>
                          <a
                            className="text-primary underline"
                            href={`/api/asset-media/${entry.mediaId}/content`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {entry.assetName} · {entry.variant}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <ol className="divide-border divide-y">
                  {segment.shots.map((shot) => {
                    const frame = frames.get(shot.id);
                    const selected = picker?.picked.includes(shot.id);
                    return (
                      <li
                        key={shot.id}
                        id={`timed-${shot.id}`}
                        tabIndex={-1}
                        aria-label={frame?.label}
                        className={`focus:ring-primary scroll-mt-24 space-y-2 px-3 py-4 text-sm break-words outline-none focus:ring-2 focus:ring-inset sm:px-4 ${selected ? "bg-primary/5" : ""}`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <strong>第 {frame?.number} 镜</strong>
                          <span className="text-muted-foreground">
                            {seconds(shot.endMs - shot.startMs)}
                          </span>
                          {shot.locked && (
                            <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                              <Lock size={12} aria-hidden />
                              已锁定
                            </span>
                          )}
                          {overflow.has(shot.id) && (
                            <span className="text-destructive text-xs">
                              话太长，这几秒念不完
                            </span>
                          )}
                          {editingShot !== shot.id && (
                            <span className="ml-auto flex gap-2">
                              {picker && (
                                <button
                                  type="button"
                                  className={`${button} aria-pressed:bg-primary aria-pressed:text-primary-foreground`}
                                  aria-pressed={selected}
                                  aria-label={`${selected ? "已选" : "选择"}${frame?.label}`}
                                  onClick={() => picker.choose([shot.id])}
                                >
                                  {selected ? "已选中" : "选给导演"}
                                </button>
                              )}
                              <button
                                type="button"
                                className={button}
                                aria-label={`编辑镜头 ${shot.id}`}
                                disabled={busy}
                                onClick={() => onEdit(shot.id)}
                              >
                                修改
                              </button>
                            </span>
                          )}
                        </div>
                        <p className="leading-6">{shot.visual}</p>
                        {shot.dialogue && (
                          <p className="border-primary/40 border-l-2 pl-3 font-medium">
                            {shot.speaker}：{shot.dialogue}
                          </p>
                        )}
                        {editingShot === shot.id ? (
                          <StoryboardShotForm
                            shot={shot}
                            editableDialogue={editableDialogue}
                            original={original(shot)}
                            scriptHref={scriptHref}
                            onSave={(edit) => onSave(shot, edit)}
                            onCancel={() => onEdit(null)}
                          />
                        ) : (
                          <details className="text-xs">
                            <summary className="text-muted-foreground cursor-pointer py-1">
                              拍法和依据
                            </summary>
                            <dl className="mt-1 space-y-1">
                              <Row label="景别">{shot.shotSize}</Row>
                              <Row label="镜头">{cameraText(shot.camera)}</Row>
                              <Row label="灯光">{written(shot.lighting)}</Row>
                              <Row label="声音">{shot.sound}</Row>
                              {shot.direction && (
                                <>
                                  <Row label="这镜要说">
                                    {shot.direction.intent}
                                  </Row>
                                  <Row label="看哪里">
                                    {shot.direction.focus}
                                  </Row>
                                  <Row label="为什么这样拍">
                                    {shot.direction.framingReason}
                                  </Row>
                                  <Row label="机位">
                                    {shot.direction.cameraPosition}
                                  </Row>
                                  <Row label="表演">
                                    {shot.direction.performance}
                                  </Row>
                                  <Row label="谁出镜">
                                    {shot.direction.characters
                                      .map(
                                        ({ name, framing }) =>
                                          `${name} ${framing}`
                                      )
                                      .join("、")}
                                  </Row>
                                  <Row label="道具">
                                    {shot.direction.props.join("、")}
                                  </Row>
                                </>
                              )}
                              <Row label="和前后接">
                                {written(shot.continuity)}
                              </Row>
                              {shot.evidenceLayers?.map((layer, index) => (
                                <Row
                                  label="画面文字"
                                  key={`${layer.assetId}/${index}`}
                                >
                                  {layer.prop} · 第 {layer.sourceLine} 行 · 镜内{" "}
                                  {layer.startMs}–{layer.endMs}ms{"\n"}
                                  {layer.text}
                                </Row>
                              ))}
                              <Row label="原文">
                                {original(shot).join("\n")}
                              </Row>
                              <Row label="时间">
                                {storyboardTime(shot.startMs)}–
                                {storyboardTime(shot.endMs)} · {shot.id}
                              </Row>
                            </dl>
                          </details>
                        )}
                      </li>
                    );
                  })}
                </ol>
                <div className="border-border space-y-2 border-t px-3 py-2 text-xs sm:px-4">
                  {(segment.hook || segment.blocking) && (
                    <details>
                      <summary className="text-muted-foreground cursor-pointer py-1">
                        这一段怎么安排
                      </summary>
                      {segment.hook && (
                        <p>
                          {segment.hook} · {segment.function}
                        </p>
                      )}
                      {segment.blocking && (
                        <pre className="whitespace-pre-wrap">
                          {segment.blocking}
                        </pre>
                      )}
                    </details>
                  )}
                  <TimedSegmentPrompt
                    key={promptVersion}
                    version={promptVersion}
                    model={modelId || undefined}
                    modelConfigId={modelConfigId || undefined}
                    blocked={promptBlocked}
                    aspect={board.options.aspect}
                    originMs={segment.startMs}
                    shots={segment.shots.map((shot) => ({
                      ...shot,
                      visual: timedShotDirectionVisual(shot),
                      action: shot.direction?.performance ?? shot.action,
                    }))}
                  />
                </div>
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

export function SourceLines({ episode }: { episode: SourceEpisode }) {
  return (
    <section className="bg-muted/40 rounded-lg p-3" aria-label="本集原文">
      <h3 className="mb-2 font-medium">本集原文</h3>
      <ul className="space-y-2 text-sm">
        {episode.scenes.map((scene) => (
          <li key={scene.id}>
            <strong>
              {scene.id} · {scene.location || "地点待核对"}
            </strong>
            {scene.lines.map((line) => (
              <p
                className="break-words"
                key={line.line}
                id={`timed-line-${line.line}`}
                tabIndex={-1}
              >
                {line.speaker ? `${line.speaker}：` : "△"}
                {line.text}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
export function TimingBreakdown({ board }: { board: TimedEpisode }) {
  const summary = beatSummary(board);
  return (
    <div className="basis-full space-y-1 text-sm">
      <p>
        全集预计 {board.durationMs / 1000} 秒 · {summary.delta}
      </p>
      <p className="text-muted-foreground text-xs">
        {summary.scenes
          .map(
            (s) =>
              "第" +
              s.n +
              "场 " +
              s.ms / 1000 +
              " 秒" +
              (s.measured ? "（" + s.measured + " 镜实测）" : "")
          )
          .join(" · ")}
      </p>
      {summary.solutions.map((text) => (
        <p key={text}>{text}</p>
      ))}
      {summary.scenes.some((s) => s.purpose) && (
        <details>
          <summary className="cursor-pointer">场次意图和关键动作</summary>
          {summary.scenes.map(
            ({ purpose, n }) =>
              purpose && (
                <p key={n}>
                  第{n}场 · {purpose.understand} · {purpose.visibleAction} ·{" "}
                  {purpose.change}
                </p>
              )
          )}
        </details>
      )}
    </div>
  );
}
