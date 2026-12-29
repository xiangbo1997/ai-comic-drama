import { boardSaved } from "@/services/assets/episode-events";
import {
  strictStoryboardSchema,
  readStoryboardJSON,
} from "./creation-storyboard-response";
import {
  candidateReviewPolicy,
  priorSceneApproval,
  type SceneApproval,
  candidateVerdict,
  applyReviewEdits,
  directorReviewIssues,
  revisionNotes,
  revisionPolicy,
  verdict,
  reviewShot,
} from "@/lib/director-candidate-review";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { checkTextSafety } from "@/lib/content-safety";
import {
  type RevisionSpec,
  RevisionSpecZ,
  type CreationQuestion,
} from "@/lib/creation-choices";
import type { CreationRun } from "@/lib/creation-agent";
import type { CreationReceipt } from "@/lib/creation-conversation";
import {
  timedDocumentSchema,
  validateStoryboardDocument,
  type TimedDocument,
  type TimedScene,
  type TimedShot,
} from "@/lib/timed-storyboard";
import {
  compileScene,
  type RevisionContext,
  type ExecutionShot,
} from "@/lib/storyboard-execution";
import {
  applyDirectorRepair,
  directorRepairEditsSchema,
  directorRepairIssues,
  fallbackDirectorRepairEdits,
} from "@/lib/director-repair";
import {
  conservativeScenePlan,
  applyScenePlan,
  amendSceneBatches,
  correctablePlan,
  sceneRepairBatches,
  correctionPolicy,
  compactScenePlan,
  structuredScenePolicy,
  structuredScenePlan,
  mergeSceneCorrection,
  sceneMemory,
  sceneRepairInput,
  sceneRepairPolicy,
} from "@/lib/director-scene-repair";
import {
  blockingContinuityIssue,
  reviewTimedContinuity,
} from "@/lib/video-board-continuity";
import { workspaceDirectorContext } from "./episode-cast";
import { lockWritingWorkspace } from "./screenplay/store";
import { verifyDirectorSource } from "./screenplay/storyboard";

type Db = Prisma.TransactionClient;
type Thread = {
  userId: string;
  thread: string;
  sessionId?: string;
  requestId: string;
};
type Candidate = {
  requestId: string;
  runId: string;
  workspaceId: string;
  scriptRevisionId: string;
  contentHash: string;
  dependenciesHash: string;
  sourceStoryboardRevisionId: string;
  sourceVersion: number;
  supplementId?: string;
  assetsHash: string;
  spec: RevisionSpec;
  scenes: TimedScene[];
  execution: ExecutionShot[];
  approvals?: SceneApproval[];
  status: "pending" | "adopted" | "discarded";
  adoptedVersion?: number;
};
const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const conflict = "正文、分镜版本或已选参考图已变化，请按当前版本重新生成候选。";
const workspaceOf = (run: CreationRun) =>
  run.writingWorkspaceId ?? run.result?.screenplayId;
function candidateScope(input: Thread, run: CreationRun) {
  return "candidate:" + stableHash([input.thread, input.sessionId, run.id]);
}
const shots = (scene: TimedScene) => scene.segments.flatMap((g) => g.shots);
async function baseSource(
  db: Db,
  userId: string,
  run: CreationRun,
  episode: number,
  locking = false
) {
  const workspaceId = workspaceOf(run);
  if (!workspaceId || episode > run.brief.episodeCount)
    throw Error("请先指定已有分镜的集号。");
  if (locking) await lockWritingWorkspace(db, userId, workspaceId);
  const unitKey = "episode-" + episode;
  const script = await db.writingArtifact.findFirst({
    where: {
      workspaceId,
      workspace: { userId, deletedAt: null, version: run.writingVersion },
      unitKey,
      kind: "script",
      stale: false,
    },
    select: {
      currentRevision: {
        select: { id: true, contentHash: true, dependenciesHash: true },
      },
    },
  });
  const current = script?.currentRevision;
  if (!current) throw Error(conflict);
  const scope = "standalone:script-" + current.id;
  if (locking)
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"timed-storyboard:" + userId + ":" + scope},0))`;
  const row = await db.timedStoryboardRevision.findFirst({
    where: { userId, scope },
    orderBy: { version: "desc" },
  });
  const doc = row && timedDocumentSchema.safeParse(row.document).data;
  if (
    !row ||
    !doc?.screenplay ||
    doc.screenplay.workspaceId !== workspaceId ||
    doc.screenplay.unitKey !== unitKey ||
    doc.screenplay.revisionId !== current.id ||
    doc.boards.length !== 1 ||
    doc.boards[0].episodeId !== String(episode)
  )
    throw Error(
      "第 " + episode + " 集没有与当前正文绑定的分镜，请先生成本集分镜。"
    );
  return {
    doc,
    scope,
    current,
    workspaceId,
    sourceStoryboardRevisionId: row.id,
    sourceVersion: row.version,
    board: doc.boards[0],
  };
}
type Base = Awaited<ReturnType<typeof baseSource>>;

export async function bindRevisionOptions(
  userId: string,
  run: CreationRun,
  questions: CreationQuestion[]
) {
  if (questions.length !== 1) return;
  for (const option of questions[0].options) {
    if (typeof option === "string" || !option.revision || option.optionId)
      continue;
    const spec = option.revision;
    try {
      const source = await baseSource(prisma, userId, run, spec.episode);
      if (
        (spec.sourceVersion && spec.sourceVersion !== source.sourceVersion) ||
        spec.sceneIds?.some(
          (id) => !source.board.scenes.some((s) => s.id === id)
        )
      )
        throw Error(conflict);
      option.sourceId = source.sourceStoryboardRevisionId;
      option.optionId = randomUUID();
      option.description = `第 ${spec.episode} 集 v${source.sourceVersion} · ${spec.sceneIds?.join("、") ?? "整集"} · 另存${spec.repair === "director_continuity" ? "导演修复" : spec.deliverable === "storyboard_with_muse_execution" ? " Muse 执行稿" : "分镜描述"}候选`;
    } catch {
      delete option.revision;
      option.description = "当前分镜来源待核对，只提交偏好。";
    }
  }
}

export async function revisionReferences(
  db: Db,
  userId: string,
  workspaceId: string
): Promise<RevisionContext> {
  const context = await workspaceDirectorContext(db, userId, workspaceId);
  const assets = context?.assets ?? [];
  const variants = await db.libraryAssetVariant.findMany({
    where: {
      userId,
      role: "base",
      revisionId: {
        in: assets.flatMap((a) =>
          a.currentRevisionId ? [a.currentRevisionId] : []
        ),
      },
    },
    select: {
      assetId: true,
      revisionId: true,
      selectedMediaId: true,
      revision: { select: { definition: true } },
      media: {
        where: { userId, technicalStatus: "valid" },
        select: { id: true },
      },
    },
  });
  return {
    cast: context?.cast ?? [],
    references: assets.flatMap((a) => {
      if (!a.id) return [];
      const v = variants.filter(
        (v) => v.assetId === a.id && v.revisionId === a.currentRevisionId
      );
      const selected = v.length === 1 ? v[0] : undefined;
      const definition = selected?.revision.definition as
        | { clothing?: unknown; costume?: unknown; description?: unknown }
        | undefined;
      const look =
        definition?.clothing ??
        definition?.costume ??
        String(definition?.description ?? "").match(
          /(?:服装|穿着|衣着|着装)[：:| ]+([^|\n]{1,80})/u
        )?.[1];
      return [
        {
          assetId: a.id,
          name: a.name,
          kind: a.kind,
          revisionId: a.currentRevisionId,
          mediaId: selected?.media.find(
            (m) => m.id === selected.selectedMediaId
          )?.id,
          ...(a.kind === "character" && {
            look:
              typeof look === "string"
                ? look.slice(0, 100)
                : "服装随主图，细节待核",
          }),
        },
      ];
    }),
  };
}

// 独立导演副本只提供同一来源、同一镜头设计的结构化状态。多份匹配时不自行选版。
export function matchingSupplement(doc: TimedDocument, other: TimedDocument) {
  const signature = (d: TimedDocument) =>
    stableHash([
      d.source,
      d.screenplay,
      d.boards.map((b) => [
        b.episodeId,
        b.scenes.map((s) => [
          s.id,
          s.location,
          s.axis,
          shots(s).map((t) => [
            t.id,
            t.startMs,
            t.endMs,
            t.sourceLine,
            t.action,
            t.visual,
            t.speaker,
            t.dialogue,
            t.camera,
            t.direction?.performance,
          ]),
        ]),
      ]),
    ]);
  return signature(doc) === signature(other);
}
async function supplementFor(userId: string, source: Base) {
  const rows = await prisma.timedStoryboardRevision.findMany({
    where: {
      userId,
      scope: { startsWith: "standalone:director-" },
      document: {
        path: ["screenplay", "revisionId"],
        equals: source.current.id,
      },
    },
    orderBy: { version: "desc" },
    distinct: ["scope"],
    take: 10,
  });
  const matches = rows.flatMap((row) => {
    const doc = timedDocumentSchema.safeParse(row.document).data;
    return doc && matchingSupplement(source.doc, doc)
      ? [{ id: row.id, board: doc.boards[0] }]
      : [];
  });
  return matches.length === 1 ? matches[0] : undefined;
}
type Rewrite = (shots: TimedShot[], scene: TimedScene) => Promise<string>;
type DirectorRepair = (
  shots: TimedShot[],
  scene: TimedScene,
  issues: ReadonlyMap<string, string[]>,
  continuity?: {
    policy: string;
    content: string;
    schema?: Record<string, unknown>;
  }
) => Promise<string>;
const edits = z
  .array(
    z
      .object({ id: z.string(), visual: z.string().trim().min(1).max(1200) })
      .strict()
  )
  .min(1)
  .max(10);
async function rewriteScene(scene: TimedScene, rewrite: Rewrite) {
  const items = shots(scene);
  for (let i = 0; i < items.length; i += 10) {
    const part = items.slice(i, i + 10);
    const answer = await rewrite(part, scene);
    let result;
    try {
      result = edits.parse(
        JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/giu, ""))
      );
    } catch {
      throw Error(scene.id + " 的修订内容不完整，请重试。原版未改动。");
    }
    if (
      result.length !== part.length ||
      !checkTextSafety(answer).safe ||
      result.some((r, j) => r.id !== part[j].id)
    )
      throw Error("分镜修订未通过逐镜核对，请重试。");
    part.forEach((shot, j) => {
      shot.visual = result[j].visual;
    });
  }
}
function parseModelJson(answer: string) {
  return answer.trim().replace(/^```(?:json)?\s*|\s*```$/giu, "");
}
async function repairScene(scene: TimedScene, repair: DirectorRepair) {
  const items = shots(scene);
  const issues = new Map(
    items
      .map((shot) => [shot.id, directorRepairIssues(shot)] as const)
      .filter(([, values]) => values.length)
  );
  if (!issues.size) return false;
  const targets = items.filter((shot) => issues.has(shot.id));
  const answer = await repair(targets, scene, issues);
  if (!checkTextSafety(answer).safe) throw Error("导演回复未通过内容检查。");
  let result: z.infer<typeof directorRepairEditsSchema>;
  try {
    result = directorRepairEditsSchema.parse(
      JSON.parse(parseModelJson(answer))
    );
  } catch {
    // 网关截断或模型夹带说明时，回退到当前分镜上下文可确定的最小补丁。
    // 仍然经过同一套逐镜预检，无法补齐时才把失败回执交给作者。
    result = fallbackDirectorRepairEdits(targets, scene);
  }
  if (
    result.length !== targets.length ||
    result.some((edit, index) => edit.id !== targets[index].id)
  ) {
    result = fallbackDirectorRepairEdits(targets, scene);
  }
  let repaired: TimedScene;
  try {
    repaired = applyDirectorRepair([scene], result)[0];
  } catch {
    result = fallbackDirectorRepairEdits(targets, scene);
    repaired = applyDirectorRepair([scene], result)[0];
  }
  let remaining = targets.flatMap((shot) => {
    const repairedShot = repaired.segments
      .flatMap((segment) => segment.shots)
      .find((item) => item.id === shot.id);
    return repairedShot ? directorRepairIssues(repairedShot) : ["镜头不存在"];
  });
  if (remaining.length) {
    result = fallbackDirectorRepairEdits(targets, scene);
    repaired = applyDirectorRepair([scene], result)[0];
    remaining = targets.flatMap((shot) => {
      const repairedShot = repaired.segments
        .flatMap((segment) => segment.shots)
        .find((item) => item.id === shot.id);
      return repairedShot ? directorRepairIssues(repairedShot) : ["镜头不存在"];
    });
  }
  if (remaining.length)
    throw Error(scene.id + " 的导演修复内容不完整，请重试。原版未改动。");
  scene.segments = repaired.segments;
  return true;
}
function verifyCandidate(source: Base, c: Candidate, context: RevisionContext) {
  if (
    c.workspaceId !== source.workspaceId ||
    source.current.id !== c.scriptRevisionId ||
    source.current.contentHash !== c.contentHash ||
    source.current.dependenciesHash !== c.dependenciesHash ||
    c.sourceStoryboardRevisionId !== source.sourceStoryboardRevisionId ||
    c.assetsHash !== stableHash(context)
  )
    throw Error(conflict);
  const doc = structuredClone(source.doc);
  doc.boards[0].scenes = doc.boards[0].scenes.map(
    (s) => c.scenes.find((t) => t.id === s.id) ?? s
  );
  timedDocumentSchema.parse(doc);
  validateStoryboardDocument(doc);
  return doc;
}
function directorReviewable(c: Candidate) {
  return (
    c.status === "pending" &&
    c.spec.repair === "director_continuity" &&
    !c.spec.pilot &&
    !c.spec.sceneIds &&
    c.spec.deliverable === "storyboard_with_muse_execution" &&
    c.execution.length === c.scenes.flatMap(shots).length
  );
}

// 委托只绑定本轮服务器签发的完整导演候选。业务检查与模型审片分开，模型不能直接写入分镜。
export async function reviewAndResolveCandidate(
  input: Thread,
  run: CreationRun,
  id: string,
  review: (
    scene: string,
    policy: string,
    content: string,
    schema: Record<string, unknown>
  ) => Promise<string>,
  previousReview?: string
): Promise<CreationReceipt> {
  const row = await prisma.timedStoryboardRevision.findFirst({
    where: { userId: input.userId, scope: candidateScope(input, run) },
    orderBy: { version: "desc" },
  });
  if (!row || row.id !== id) throw Error(conflict);
  const c = row.document as unknown as Candidate;
  if (c.runId !== run.id || !directorReviewable(c)) throw Error(conflict);
  const source = await baseSource(prisma, input.userId, run, c.spec.episode);
  await verifyDirectorSource(input.userId, source.doc);
  const context = await revisionReferences(prisma, input.userId, c.workspaceId);
  const doc = verifyCandidate(source, c, context);
  const all = source.board.scenes.flatMap(shots);
  if (
    !matchingSupplement(source.doc, doc) ||
    all.length !== c.execution.length ||
    all.some(
      (t, i) =>
        t.locked ||
        c.execution[i].sourceShotId !== t.id ||
        c.execution[i].layers.length !== 5
    ) ||
    c.scenes.length !== source.board.scenes.length ||
    c.scenes.some((s, i) => s.id !== source.board.scenes[i].id)
  )
    throw Error("候选缺镜、含锁定镜头或原文已变，请重新核对。");
  const issue = reviewTimedContinuity(doc.boards[0]).find((r) =>
    blockingContinuityIssue(r)
  );
  if (issue)
    throw Error(issue.shotId + " " + blockingContinuityIssue(issue)!.message);
  const decisions: { scene: string; issues: string[]; reason: string }[] = [];
  // 已签发的同一候选复核回执只作修订参考，不能作为通过依据。另存新候选后重新逐镜复核。
  const feedback = previousReview?.startsWith(
    "已核对全部 " + all.length + " 镜，保留原版和原候选。"
  )
    ? previousReview
        .split("【待作者选择】")[0]
        .split("\n")
        .filter((line) => line.length <= 600)
    : [];
  const resume = feedback.some((line) =>
    all.some((t) => line.startsWith(t.id))
  );
  const approvals: SceneApproval[] = [];
  let offset = 0;
  for (const scene of c.scenes) {
    if (resume) {
      const notes = feedback.filter((line) =>
        shots(scene).some((t) => line.startsWith(t.id))
      );
      decisions.push({
        scene: scene.id,
        issues: [...new Set([...notes, ...directorReviewIssues(scene)])],
        reason: "上次复核有待校正项",
      });
      continue;
    }
    const items = shots(scene);
    const rows = c.execution.slice(offset, offset + items.length);
    const material = {
      scene: scene.id,
      axis: scene.axis,
      anchor: scene.anchor,
      requiredCorrections: directorReviewIssues(scene),
      previousAxis: c.scenes[c.scenes.indexOf(scene) - 1]?.axis,
      context:
        "首行描述为入镜承接，动作和视线转移后才到镜末。画面左右以当前机位构图为准。切换特写无需重建全体人物。pauseMs 是必须保留的镜末停顿毫秒数，整句结束后留足此时长。",
      prior: offset ? reviewShot(c.execution[offset - 1]) : null,
      shots: items.map((t, i) => ({
        ...reviewShot(rows[i]),
        pauseMs: t.direction?.pauseMs,
        action: t.action,
        visual: t.visual,
        dialogue: t.dialogue,
        speaker: t.speaker,
      })),
    };
    const inputHash = stableHash([
      input.userId,
      run.id,
      c.sourceStoryboardRevisionId,
      c.assetsHash,
      candidateReviewPolicy,
      scene,
      rows,
      material,
    ]);
    const ids = items.map((t) => t.id);
    const decision =
      priorSceneApproval(c.approvals, inputHash, scene.id, ids) ??
      candidateVerdict(
        await review(
          scene.id,
          candidateReviewPolicy,
          JSON.stringify(material),
          strictStoryboardSchema(z.toJSONSchema(verdict))
        ),
        scene.id,
        ids
      );
    decision.issues.push(...material.requiredCorrections);
    if (decision.approve && !decision.issues.length)
      approvals.push({ inputHash, decision });
    decisions.push(decision);
    offset += items.length;
  }
  const issues = decisions.flatMap((d) => d.issues);
  if (issues.length) {
    let revised = c.scenes;
    const details = issues.join("\n");
    try {
      // 委托复核未通过时只另存修订候选，不能将模型修改直接变成正式稿。
      for (const decision of decisions.filter((d) => d.issues.length)) {
        const scene = revised.find((s) => s.id === decision.scene)!;
        const schema = strictStoryboardSchema(z.toJSONSchema(revisionNotes));
        const local = shots(scene);
        const ids = local.map((t) => t.id);
        const properties = schema.properties as {
          edits: { items: { properties: { id: { enum?: string[] } } } };
        };
        properties.edits.items.properties.id.enum = ids;
        let problem: string | undefined;
        for (let tryIndex = 0; tryIndex < 3; tryIndex++) {
          const answer = await review(
            "修订 " + scene.id,
            revisionPolicy +
              "仅提交 allowed 内的本场镜号，每镜一行。跨场意见只调整当前场的承接镜头。角色名必须与 actors 相同。请在构图 composition 纠正轴线、方位冲突，并解释前后转场或反打依据。交接冲突须回溯有动作的原镜，同一状态后面会自动继承，绝不在没有 action 的台词镜上填写 props。",
            JSON.stringify({
              allowed: ids,
              problem,
              issues: decision.issues,
              scene: scene.id,
              axis: scene.axis,
              shots: local.map((t) => ({
                id: t.id,
                action: t.action,
                visual: t.visual,
                performance: t.direction?.performance,
                durationMs: t.endMs - t.startMs,
                pauseMs: t.direction?.pauseMs,
                dialogue: t.dialogue,
                speech:
                  !t.dialogueLines?.length && t.dialogue && t.direction?.audio
                    ? [
                        t.direction.audio.speechStartMs,
                        t.direction.audio.speechEndMs,
                      ]
                    : null,
                before: t.stateBefore?.props,
                after: t.stateAfter?.props,
                actors: t.stateAfter?.characters.map((a) => [
                  a.name,
                  a.gaze,
                  a.position,
                  a.pose,
                  a.screenSide,
                ]),
                composition: t.direction?.composition,
              })),
            }),
            schema
          ).catch(() => {
            throw Error("修订模型没有返回完整回执，请重试。");
          });
          try {
            const draft = applyReviewEdits(
              revised,
              scene.id,
              context.cast,
              readStoryboardJSON(answer)
            );
            const remaining = draft
              .filter((s) => s.id === scene.id)
              .flatMap(directorReviewIssues);
            if (remaining.length) throw Error(remaining[0]);
            for (const item of draft) compileScene(item, context);
            const problem = reviewTimedContinuity({
              ...source.board,
              scenes: draft,
            }).find((r) => blockingContinuityIssue(r));
            if (problem)
              throw Error(problem.shotId + " " + problem.issues[0].message);
            revised = draft;
            break;
          } catch (e) {
            problem =
              e instanceof z.ZodError
                ? "字段错误 " + e.issues[0].path.join(".")
                : e instanceof Error
                  ? e.message.slice(0, 160)
                  : "未通过镜号检查";
            if (tryIndex === 2) throw Error(scene.id + " " + problem);
          }
        }
      }
      const updated = {
        ...c,
        requestId: input.requestId,
        scenes: revised,
        approvals: resume ? c.approvals : approvals,
        execution: revised.flatMap((scene) => compileScene(scene, context)),
      };
      const checked = verifyCandidate(source, updated, context);
      if (
        !matchingSupplement(source.doc, checked) ||
        stableHash(c.scenes) === stableHash(revised)
      )
        throw Error("原稿有变或没有有效修订。");
      const issue = reviewTimedContinuity(checked.boards[0]).find((r) =>
        blockingContinuityIssue(r)
      );
      if (issue)
        throw Error(
          issue.shotId + " " + blockingContinuityIssue(issue)!.message
        );
      const remaining = revised.flatMap(directorReviewIssues);
      if (remaining.length) throw Error(remaining[0]);
      const next = await saveCandidate(input, run, updated, {
        id,
        hash: stableHash(c),
      });
      return {
        ...next,
        text:
          "创作 Agent 已逐镜复核并另存修订候选，待复核通过后采用。\n" +
          details +
          "\n" +
          next.text,
      };
    } catch (e) {
      return {
        ...receipt(id, c),
        text:
          "已核对全部 " +
          all.length +
          " 镜，保留原版和原候选。未提交视频。\n" +
          details +
          "\n" +
          (e instanceof Error &&
          !(e instanceof z.ZodError) &&
          /^(?:[0-9]+-[0-9]+|原稿|修订模型|正文、分镜)/u.test(e.message) &&
          checkTextSafety(e.message).safe
            ? e.message.slice(0, 150)
            : "修订未通过复验，请重新复核。"),
      };
    }
  }
  const saved = await resolveCandidate(input, run, id, "adopt", stableHash(c));
  return {
    ...saved,
    text:
      saved.text +
      "\n创作 Agent 已逐场复核并决定采用。\n" +
      decisions.map((d) => d.scene + " " + d.reason).join("\n"),
  };
}

function receipt(id: string, c: Candidate): CreationReceipt {
  const count = c.scenes.flatMap(shots).length;
  const name = `第 ${c.spec.episode} 集 · ${c.scenes.map((s) => s.id).join("、")} · ${count} 镜`;
  const pending = c.status === "pending";
  const checks = c.execution.filter((e) => e.notes.length).length;
  const action = pending
    ? `已从 v${c.sourceVersion} 另存${c.spec.repair === "director_continuity" ? "导演修复" : c.execution.length ? " Muse 执行稿" : "分镜描述"}候选，原版仍在使用。`
    : c.status === "adopted"
      ? `已采用为 v${c.adoptedVersion}，原版 v${c.sourceVersion} 保留在历史中。`
      : "已放弃候选，原版未变。";
  return {
    text: [
      name,
      action,
      checks && `${checks} 镜有待核项，请展开逐镜查看。`,
      "未提交视频，未扣视频费用。",
    ]
      .filter(Boolean)
      .join("\n"),
    candidate: {
      id,
      episode: c.spec.episode,
      sourceVersion: c.sourceVersion,
      sceneIds: c.scenes.map((s) => s.id),
      count,
      status: c.status,
      muse: !!c.execution.length,
      ...(c.spec.repair && { repair: c.spec.repair }),
    },
    ...(c.status === "adopted" && {
      href: `/storyboards?board=script-${c.scriptRevisionId}&episodeId=${c.spec.episode}`,
      nodeId: "storyboard:" + c.spec.episode,
    }),
    ...(pending && {
      questions: [
        {
          question: name + " · 核对后选择",
          options: [
            {
              label: "采用候选分镜",
              optionId: randomUUID(),
              resolution: "adopt",
            },
            {
              label: "放弃这份候选",
              optionId: randomUUID(),
              resolution: "discard",
            },
            ...(directorReviewable(c)
              ? [
                  {
                    label: "委托创作 Agent 逐镜复核，通过后采用整集分镜",
                    optionId: randomUUID(),
                    resolution: "director_review" as const,
                    description:
                      "只复核当前候选，发现问题另存修订候选，保留原版，不提交视频。",
                  },
                ]
              : []),
          ],
        },
      ],
    }),
  };
}
export type DirectorProgress = {
  key: string;
  answers: string[];
  checked?: number;
  pendingShots?: string[];
  shots?: Record<
    string,
    {
      dependency: string;
      attempts: number;
      state: "running" | "passed" | "simplified" | "blocked";
    }
  >;
};

export async function generateRevision(
  input: Thread,
  run: CreationRun,
  raw: RevisionSpec,
  rewrite: Rewrite,
  sourceId?: string,
  repairDirector?: DirectorRepair,
  progress?: {
    prior?: DirectorProgress;
    issue?: string;
    save: (value: DirectorProgress) => Promise<void>;
  }
) {
  const spec = RevisionSpecZ.parse(raw);
  const source = await baseSource(prisma, input.userId, run, spec.episode);
  if (
    (sourceId && sourceId !== source.sourceStoryboardRevisionId) ||
    (spec.sourceVersion && spec.sourceVersion !== source.sourceVersion)
  )
    throw Error(conflict);
  await verifyDirectorSource(input.userId, source.doc);
  const scenes = structuredClone(
    source.board.scenes.filter(
      (s) => !spec.sceneIds || spec.sceneIds.includes(s.id)
    )
  );
  if (
    !scenes.length ||
    (spec.sceneIds && scenes.length !== spec.sceneIds.length)
  )
    throw Error("指定场号不在当前分镜中，请核对场号再试。");
  const singleRepair =
    spec.repair === "director_continuity" &&
    process.env.DIRECTOR_SHOT_REPAIR !== "0";
  if (!singleRepair && scenes.flatMap(shots).some((s) => s.locked))
    throw Error("本次范围含锁定镜头，请缩小范围或先解锁。");
  const context = await revisionReferences(
    prisma,
    input.userId,
    source.workspaceId
  );
  const muse = spec.deliverable === "storyboard_with_muse_execution";
  const supplement =
    muse || spec.repair ? await supplementFor(input.userId, source) : undefined;
  if (spec.repair === "director_continuity") {
    if (!repairDirector) throw Error("缺少导演修复模型回调，请重试。");
    if (
      supplement ||
      (singleRepair &&
        scenes.some((s) =>
          shots(s).some((t) => t.stateBefore && t.stateAfter)
        )) ||
      scenes.every((s) => shots(s).every((t) => t.stateBefore && t.stateAfter))
    ) {
      const memory = sceneMemory();
      // 只在同会话失败后接续完全相同的正文、分镜、档案与范围。旧答复也要重新逐镜校验。
      const keyParts = [
        input.userId,
        run.id,
        source.current.id,
        source.sourceStoryboardRevisionId,
        context,
        supplement?.id,
        spec,
      ];
      const individual = process.env.DIRECTOR_SHOT_REPAIR !== "0";
      const key = stableHash([
        ...keyParts,
        structuredScenePolicy,
        ...(individual ? ["single-v1"] : []),
      ]);
      const failedShots: string[] = [];
      const legacy =
        progress?.prior?.key === stableHash([...keyParts, sceneRepairPolicy]);
      const prior =
        progress?.prior && (progress.prior.key === key || legacy)
          ? [...progress.prior.answers]
          : [];
      const schema = strictStoryboardSchema(
        z.toJSONSchema(structuredScenePlan)
      );
      const answers: string[] = [];
      let checkedShots = 0;
      const states: NonNullable<DirectorProgress["shots"]> = {
        ...(progress?.prior?.key === key ? progress.prior.shots : {}),
      };
      const persist = () =>
        progress?.save({
          key,
          answers: [...answers],
          checked: checkedShots,
          pendingShots: [...failedShots],
          shots: structuredClone(states),
        });
      for (const original of scenes) {
        const extra = supplement?.board.scenes.find(
          (s) => s.id === original.id
        );
        if (!individual) compileScene(original, context, extra);
        const cached = prior[answers.length];
        // 旧协议只复用已核完整场次。未完成场次须连同前段重新核对持物手和后续动作。
        const reuse = !legacy || (cached && correctablePlan(cached, original));
        const batches = sceneRepairBatches(
          original,
          cached,
          individual && !legacy ? 1 : 5
        );
        const previous = prior.slice(
          answers.length,
          answers.length + batches.length
        );
        const issue = progress?.issue;
        if (
          !individual &&
          reuse &&
          issue &&
          previous.length &&
          shots(original).some((t) => issue.includes(t.id + " 入镜")) &&
          previous.every((value, i) => correctablePlan(value, batches[i]))
        ) {
          const history = previous.flatMap((value) => JSON.parse(value).shots);
          const approved = batches.slice(0, previous.length).flatMap(shots);
          const amend = await repairDirector(approved, original, new Map(), {
            schema,
            policy:
              structuredScenePolicy +
              "现在是跨批次回溯。后镜入镜已经出现物理冲突，必须在此前有原文动作依据的镜头消除原因。先检查哪一镜松开、放置或归还了物品，松开后不再占手，无人持物时用 null 和 none。保留明确交接与明确的手别。history 是可改的已核镜头，每行[镜号,焦距,视线,变化]，变化为[实物编号,持有人,手别,位置,状态]。只在 history 中选择需调整的镜号，按具名字段返回完整替换行。保留无需修改的同镜物件变化。禁止修改后镜、镜头列表和初始值。aliases 和 initial 给空数组。",
            content: JSON.stringify({
              ...sceneRepairInput(original, memory.history),
              history,
              problem: issue.slice(0, 450),
            }),
          });
          if (!checkTextSafety(amend).safe)
            throw Error("导演回溯未通过安全检查。");
          const revised = amendSceneBatches(
            previous,
            compactScenePlan(readStoryboardJSON(amend))
          );
          prior.splice(answers.length, previous.length, ...revised);
        }
        for (const scene of batches) {
          const originals = shots(scene);
          const shotId = originals[0].id;
          if (individual) {
            // 每次只在当前镜的副本上补入同源资料。坏镜与人工锁不阻止后续独立镜的检查。
            try {
              const copy = structuredClone(scene);
              const supplementPart =
                extra &&
                sceneRepairBatches(extra, undefined, 1).find(
                  (s) => shots(s)[0]?.id === shotId
                );
              compileScene(copy, context, supplementPart);
              shots(copy).forEach((s, i) => Object.assign(originals[i], s));
            } catch {
              failedShots.push(...originals.map((s) => s.id));
              answers.push("");
              states[shotId] = {
                dependency: stableHash(scene),
                attempts: 0,
                state: "blocked",
              };
              Object.assign(memory, sceneMemory());
              await persist();
              continue;
            }
          }
          const dependency = stableHash(
            sceneRepairInput(scene, memory.history)
          );
          const state = (states[shotId] = {
            dependency,
            attempts:
              states[shotId]?.dependency === dependency
                ? states[shotId].attempts
                : 0,
            state: "running",
          } as NonNullable<DirectorProgress["shots"]>[string]);
          let problem: string | undefined;
          let draft: string | undefined;
          const saved = reuse ? prior[answers.length] : undefined;
          let accepted = false;
          for (
            let attempt = saved ? -1 : individual ? state.attempts : 0;
            attempt < 4;
            attempt++
          ) {
            if (individual && attempt >= 0 && attempt < state.attempts)
              continue;
            const simplified = individual && attempt === 3;
            const fallback = simplified
              ? conservativeScenePlan(scene)
              : undefined;
            if (simplified && !fallback) break;
            if (individual && attempt >= 0 && !simplified) {
              // 在调用之前写入次数，租约中断后也不能重置同一输入的请求上限。
              state.attempts = attempt + 1;
              await persist();
            }
            const pending = structuredClone(scene);
            const next = structuredClone(memory);
            const rawAnswer =
              attempt < 0 && saved
                ? saved
                : (fallback ??
                  (await repairDirector(shots(scene), scene, new Map(), {
                    schema,
                    policy:
                      structuredScenePolicy + (draft ? correctionPolicy : ""),
                    content: JSON.stringify({
                      ...sceneRepairInput(scene, memory.history),
                      actions: shots(original)
                        .map((t) => [t.id, t.action])
                        .filter(([, action]) => action),
                      prior: draft ? JSON.parse(draft) : undefined,
                      problem,
                    }),
                  })));
            if (!checkTextSafety(rawAnswer).safe)
              throw Error("导演回复未通过内容检查。");
            try {
              const normalized = compactScenePlan(
                readStoryboardJSON(rawAnswer)
              );
              const answer =
                draft && !simplified
                  ? mergeSceneCorrection(draft, normalized)
                  : normalized;
              draft = correctablePlan(answer, scene);
              applyScenePlan(pending, context.cast, next, answer);
              compileScene(pending, context);
              const issue = reviewTimedContinuity({
                ...source.board,
                scenes: [pending],
              }).find((r) => blockingContinuityIssue(r));
              if (issue)
                throw Error(
                  issue.shotId + " " + blockingContinuityIssue(issue)!.message
                );
              shots(pending).forEach((t, i) => Object.assign(originals[i], t));
              Object.assign(memory, next);
              accepted = true;
              state.state = simplified ? "simplified" : "passed";
              answers.push(answer);
              break;
            } catch (error) {
              problem =
                error instanceof z.ZodError
                  ? "格式错误 " + error.issues[0].path.join(".")
                  : error instanceof SyntaxError
                    ? "JSON 格式不完整"
                    : error instanceof Error
                      ? error.message.slice(0, 150)
                      : "连戏校验失败";
              // 单镜格式或连戏错误不能丢弃同场已核项。保留空位，以便下次精确重放。
              if (individual) {
                if (simplified) break;
                continue;
              }
              if (attempt === 3 || (!draft && attempt >= 1))
                throw Error(scene.id + " 导演复核未通过，" + problem);
            }
          }
          if (accepted) checkedShots += originals.length;
          else {
            state.state = "blocked";
            answers.push("");
            failedShots.push(...originals.map((s) => s.id));
            Object.assign(memory, sceneMemory());
          }
          await persist();
        }
      }
      if (failedShots.length)
        throw Error(
          "已保留 " +
            checkedShots +
            " 镜的核对结果。还有 " +
            failedShots.length +
            " 镜未能完成，请核对人工锁、原稿和道具交接，调整后再修复本次范围。原稿未变。"
        );
      const selected = new Set(scenes.flatMap(shots).map((s) => s.id));
      const checked = reviewTimedContinuity({
        ...source.board,
        scenes: source.board.scenes.map(
          (s) => scenes.find((r) => r.id === s.id) ?? s
        ),
      });
      const issue = checked.find(
        (r) => blockingContinuityIssue(r) && selected.has(r.shotId)
      );
      if (issue)
        throw Error(
          issue.shotId + " " + blockingContinuityIssue(issue)!.message
        );
    } else {
      let changed = false;
      for (const scene of scenes)
        changed = (await repairScene(scene, repairDirector)) || changed;
      if (!changed) throw Error("当前范围没有可自动修复的导演阻断项。");
    }
  } else if (!muse) {
    for (const scene of scenes) await rewriteScene(scene, rewrite);
    if (
      scenes.every(
        (s) =>
          stableHash(s) ===
          stableHash(source.board.scenes.find((a) => a.id === s.id))
      )
    )
      throw Error(
        "模型没有给出新的画面描述，未保存重复版本。请补充修改方向再试。"
      );
  }
  const execution = muse
    ? scenes.flatMap((s) =>
        compileScene(
          s,
          context,
          supplement?.board.scenes.find((x) => x.id === s.id)
        )
      )
    : [];
  const c: Candidate = {
    requestId: input.requestId,
    runId: run.id,
    workspaceId: source.workspaceId,
    scriptRevisionId: source.current.id,
    contentHash: source.current.contentHash,
    dependenciesHash: source.current.dependenciesHash,
    sourceStoryboardRevisionId: source.sourceStoryboardRevisionId,
    sourceVersion: source.sourceVersion,
    supplementId: supplement?.id,
    assetsHash: stableHash(context),
    spec,
    scenes,
    execution,
    status: "pending",
  };
  return saveCandidate(input, run, c);
}

async function saveCandidate(
  input: Thread,
  run: CreationRun,
  c: Candidate,
  previous?: { id: string; hash: string }
) {
  const spec = c.spec;
  const scope = candidateScope(input, run);
  const userId = input.userId;
  return prisma.$transaction(async (tx) => {
    const current = await baseSource(tx, userId, run, spec.episode, true);
    await verifyDirectorSource(userId, current.doc, tx);
    verifyCandidate(
      current,
      c,
      await revisionReferences(tx, userId, c.workspaceId)
    );
    const last = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope },
      orderBy: { version: "desc" },
    });
    if (
      previous &&
      (last?.id !== previous.id || stableHash(last.document) !== previous.hash)
    )
      throw Error(conflict);
    const saved = await tx.timedStoryboardRevision.create({
      data: {
        userId,
        scope,
        document: json(c),
        version: (last?.version ?? 0) + 1,
      },
    });
    return receipt(saved.id, c);
  });
}

export async function candidateReceipt(
  input: Thread,
  run: CreationRun,
  episode?: number
) {
  const row = await prisma.timedStoryboardRevision.findFirst({
    where: { userId: input.userId, scope: candidateScope(input, run) },
    orderBy: { version: "desc" },
  });
  if (!row) return;
  const c = row.document as unknown as Candidate;
  if (
    c.workspaceId !== workspaceOf(run) ||
    c.status !== "pending" ||
    (episode && episode !== c.spec.episode)
  )
    return;
  return receipt(row.id, c);
}

export async function resolveCandidate(
  input: Thread,
  run: CreationRun,
  id: string,
  resolution: "adopt" | "discard",
  expectedHash?: string
) {
  const { userId } = input;
  const scope = candidateScope(input, run);
  return prisma.$transaction(async (tx) => {
    const workspaceId = workspaceOf(run);
    if (!workspaceId) throw Error(conflict);
    await lockWritingWorkspace(tx, userId, workspaceId);
    const latest = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope },
      orderBy: { version: "desc" },
    });
    if (!latest || latest.id !== id)
      throw Error("候选已经更新，请重新查看分镜候选。");
    const c = latest.document as unknown as Candidate;
    if (
      c.workspaceId !== workspaceId ||
      c.runId !== run.id ||
      c.status !== "pending"
    )
      throw Error("已处理该候选，请刷新查看当前版本。");
    if (expectedHash && expectedHash !== stableHash(c)) throw Error(conflict);
    if (resolution === "adopt") {
      const source = await baseSource(tx, userId, run, c.spec.episode, true);
      await verifyDirectorSource(userId, source.doc, tx);
      const doc = verifyCandidate(
        source,
        c,
        await revisionReferences(tx, userId, c.workspaceId)
      );
      c.adoptedVersion = source.sourceVersion + 1;
      // 现有工作台按正式作用域最新版本读取。仅显式采用时追加，绝不向旧版回填执行稿。
      const storedBoard = await tx.timedStoryboardRevision.create({
        data: {
          userId,
          scope: source.scope,
          version: c.adoptedVersion,
          document: json({
            ...doc,
            revisionCandidateId: id,
            ...(c.execution.length && { museExecution: c.execution }),
          }),
        },
      });
      await boardSaved(tx, userId, storedBoard);
    }
    c.status = resolution === "adopt" ? "adopted" : "discarded";
    await tx.timedStoryboardRevision.update({
      where: { id },
      data: { document: json(c) },
    });
    return receipt(id, c);
  });
}

export async function readCandidate(userId: string, id: string) {
  const row = await prisma.timedStoryboardRevision.findFirst({
    where: { userId, id, scope: { startsWith: "candidate:" } },
  });
  if (!row) return;
  const c = row.document as unknown as Candidate;
  const original = await prisma.timedStoryboardRevision.findFirst({
    where: {
      userId,
      id: c.sourceStoryboardRevisionId,
      scope: "standalone:script-" + c.scriptRevisionId,
      version: c.sourceVersion,
    },
  });
  if (
    !original ||
    !(await prisma.writingWorkspace.findFirst({
      where: { userId, id: c.workspaceId, deletedAt: null },
      select: { id: true },
    }))
  )
    return;
  const doc = timedDocumentSchema.parse(original.document);
  const before = new Map(
    doc.boards[0].scenes.flatMap(shots).map((s) => [s.id, s])
  );
  const rows = c.scenes.flatMap(shots).map((shot) => ({
    original: before.get(shot.id)!,
    candidate: shot,
    execution: c.execution.find((e) => e.sourceShotId === shot.id),
  }));
  return {
    rows,
    status: c.status,
    sourceVersion: c.sourceVersion,
    adoptedVersion: c.adoptedVersion,
    hasSupplement: !!c.supplementId,
  };
}
