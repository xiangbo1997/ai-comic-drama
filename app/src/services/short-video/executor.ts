import {
  buildMotionAudioOptions,
  trustedMotionAudioAssetPathname,
} from "@/lib/short-video/motion-audio";
import path from "node:path";
import { writeFile, copyFile } from "node:fs/promises";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig, getUserTTSConfig } from "@/lib/ai-config";
import { chargeCredits } from "@/lib/credits";
import { invariant, SvError } from "@/lib/short-video/errors";
import {
  buildScriptDirection,
  validateDirectedScript,
} from "@/lib/short-video/script-direction";
import {
  assertTrendBinding,
  type SelectedTrend,
} from "@/lib/short-video/trend-context";
import {
  buildMotionSceneDirection,
  MOTION_COMIC_SUBTITLE_STYLE,
} from "@/lib/short-video/motion-direction";
import { ScriptZ } from "@/lib/short-video/contracts";
import { stableHash } from "@/lib/short-video/hash";
import {
  assertScriptReview,
  buildScriptReviewPrompt,
} from "@/lib/short-video/script-review";
import {
  buildMemeDirectionPrompt,
  assertMemeDirection,
  type MemeDirectionEvidence,
} from "@/lib/short-video/meme-direction";
import {
  SHORT_VIDEO_SKILL_DIRECTION,
  SkillSnapshotZ,
} from "@/lib/short-video/skills";
import { parseScriptInput } from "@/lib/short-video/creation";
import {
  shortVideoConfig,
  canAccessShortVideo,
} from "@/lib/short-video/config";
import { chatCompletion, synthesizeSpeech } from "@/services/ai";
import { submitImageJob } from "@/services/generation/jobs/image";
import { submitVideoJob } from "@/services/generation/jobs/video";
import { synthesizeVideoToPath } from "@/services/video-synthesis";
import {
  copyStorageToPath,
  storageIdentityFromUrl,
  storageAccess,
} from "@/services/storage";
import type { SvRunStep } from "@prisma/client";
import { fenced, type RunLease } from "./leases";
import { ownedRun, validatePlan, verifyScenes } from "./runs";
import { PlanZ, type Plan } from "./plans";
import { json, runLock } from "./store";
import { insertScript } from "./scripts";
import {
  persistArtifact,
  withMediaTemp,
  materializeArtifact,
  artifactIdentity,
} from "./artifacts";
export async function finishStep(
  lease: RunLease,
  stepId: string,
  output: Record<string, unknown>,
  actualCredits: number
) {
  return fenced(lease, async (tx, run) => {
    const step = run.steps.find((s) => s.id === stepId);
    invariant(step);
    if (step.settledAt) return;
    invariant(
      actualCredits <= step.estimatedCredits && actualCredits >= 0,
      409,
      "COST_MISMATCH",
      "费用超过已确认单步上限"
    );
    await tx.svRunStep.update({
      where: { id: stepId },
      data: {
        status: "COMPLETED",
        actualCredits,
        settledAt: new Date(),
        output: json(output),
        completedAt: new Date(),
      },
    });
    await tx.svRun.update({
      where: { id: run.id },
      data: {
        spentCredits: { increment: actualCredits },
        reservedCredits: { decrement: step.estimatedCredits },
        version: { increment: 1 },
      },
    });
  });
}
async function paidGuard(lease: RunLease) {
  await fenced(lease, async (tx, run) => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: run.userId } });
    invariant(
      canAccessShortVideo(user) &&
        shortVideoConfig().autoSubmit &&
        !run.stopRequestedAt &&
        run.status === "RUNNING",
      409,
      "SUBMISSION_DISABLED",
      "新提交已停止"
    );
  });
}
async function bindTask(lease: RunLease, stepId: string, taskId: string) {
  await fenced(lease, async (tx, run) => {
    const step = run.steps.find((s) => s.id === stepId);
    invariant(
      step && (!step.generationTaskId || step.generationTaskId === taskId)
    );
    await tx.svRunStep.update({
      where: { id: stepId },
      data: { generationTaskId: taskId },
    });
  });
}
async function reconcileGeneration(lease: RunLease, step: SvRunStep) {
  const task = step.generationTaskId
    ? await prisma.generationTask.findUnique({
        where: { id: step.generationTaskId },
      })
    : await prisma.generationTask.findFirst({
        where: { input: { path: ["operationKey"], equals: step.operationKey } },
      });
  if (!task) return "unknown" as const;
  const input = task.input as Record<string, unknown>;
  invariant(
    input.userId === lease.userId &&
      input.shortVideoRunId === lease.runId &&
      input.operationKey === step.operationKey,
    409,
    "TASK_SCOPE",
    "任务凭证范围不符"
  );
  await bindTask(lease, step.id, task.id);
  const output = task.output as Record<string, unknown> | null;
  if (task.status === "PENDING") return "not_started" as const;
  if (task.status !== "COMPLETED") {
    if (output?.notStarted === true) {
      await prisma.generationTask.updateMany({
        where: { id: task.id, status: "FAILED" },
        data: { status: "PENDING" },
      });
      return "not_started" as const;
    }
    return "unknown" as const;
  }
  invariant(
    task.cost <= step.estimatedCredits,
    409,
    "COST_MISMATCH",
    "原任务费用超出计划"
  );
  const url = output?.[step.kind === "IMAGE" ? "imageUrl" : "videoUrl"];
  invariant(
    typeof url === "string",
    409,
    "ARTIFACT_MISSING",
    "原任务未保存有效素材凭证"
  );
  const run = await ownedRun(lease.userId, lease.runId);
  const artifact = await withMediaTemp(async (dir) => {
    const file = path.join(
      dir,
      step.kind === "IMAGE" ? "result.img" : "result.mp4"
    );
    await copyStorageToPath(storageIdentityFromUrl(url), file);
    return persistArtifact(
      lease.userId,
      run.videoId,
      file,
      step.kind === "IMAGE" ? "IMAGE" : "VIDEO",
      { runId: run.id, operationKey: step.operationKey }
    );
  });
  await finishStep(
    lease,
    step.id,
    {
      url,
      artifactId: artifact.id,
      taskId: task.id,
      conflict: output?.conflict === true,
      duration:
        typeof output?.duration === "number" ? output.duration : undefined,
    },
    task.cost
  );
  if (output?.conflict)
    await fenced(lease, async (tx, current) => {
      await tx.svRun.update({
        where: { id: current.id },
        data: {
          status: "PAUSED",
          errorCode: "ASSET_CHANGED",
          errorSummary: "生成期间素材已修改，新结果已保留",
        },
      });
    });
  return "completed" as const;
}
export async function reconcileStep(lease: RunLease, step: SvRunStep) {
  // 审稿同样可能产生供应方用量；没有已提交完成的本地回执时绝不重发。
  if (step.kind === "REVIEW") return "unknown" as const;
  if (["IMAGE", "VIDEO"].includes(step.kind))
    return reconcileGeneration(lease, step);
  if (step.kind === "SCRIPT") {
    const run = await ownedRun(lease.userId, lease.runId);
    const found = await prisma.svScriptVersion.findFirst({
      where: {
        userId: lease.userId,
        videoId: run.videoId,
        inputSnapshot: { path: ["runId"], equals: run.id },
      },
    });
    if (found) {
      await finishStep(lease, step.id, { scriptVersionId: found.id }, 0);
      return "completed" as const;
    }
    return "unknown" as const;
  }
  const existing = await prisma.svArtifact.findUnique({
    where: { operationKey: step.operationKey },
  });
  if (!existing)
    return step.kind === "COMPOSE"
      ? ("not_started" as const)
      : ("unknown" as const);
  if (step.kind === "TTS") return "unknown" as const; // TTS素材与账本在完成事务内一并登记，单独存在素材不能证明已结算。
  await finishStep(lease, step.id, { artifactId: existing.id }, 0);
  return "completed" as const;
}
export async function executeStep(
  lease: RunLease,
  step: SvRunStep,
  plan: Plan
) {
  const run = await ownedRun(lease.userId, lease.runId);
  const input = step.input as Record<string, unknown>;
  if (["IMAGE", "VIDEO", "TTS", "COMPOSE"].includes(step.kind)) {
    const planned = plan.steps.find((s) => s.key === step.key);
    const saved = run.steps.find((s) => s.id === step.id);
    // 声线与时间点也是审核内容，禁止在审稿后替换计划或单步输入。
    invariant(
      stableHash(plan) === run.planHash &&
        planned?.kind === step.kind &&
        planned.cost === step.estimatedCredits &&
        saved?.operationKey === step.operationKey &&
        stableHash(input) === step.requestFingerprint &&
        saved.requestFingerprint === step.requestFingerprint &&
        stableHash(planned.input) === step.requestFingerprint,
      409,
      "SCRIPT_REVIEW_REQUIRED",
      "生成计划或配音参数已变化，请重新计划并审核"
    );
  }
  if (step.kind === "REVIEW") {
    const saved = run.steps.find(
      (s) =>
        s.id === step.id &&
        s.kind === "REVIEW" &&
        s.operationKey === step.operationKey &&
        s.requestFingerprint === step.requestFingerprint
    );
    invariant(saved, 409, "TASK_SCOPE", "审核步骤不属于当前任务");
    if (saved.status === "COMPLETED") return "completed" as const;
    const version = await prisma.svScriptVersion.findFirst({
      where: {
        id: run.scriptVersionId!,
        userId: lease.userId,
        videoId: run.videoId,
      },
    });
    invariant(
      version &&
        stableHash(version.content) === version.contentHash &&
        version.contentHash === plan.scriptHash &&
        input.scriptHash === version.contentHash &&
        input.scriptVersionId === version.id,
      409,
      "SCRIPT_REVIEW_STALE",
      "待审脚本已变化，请重新计划"
    );
    const script = ScriptZ.parse(version.content);
    const config = await getUserLLMConfig(lease.userId, plan.configIds.LLM);
    invariant(config, 409, "SCRIPT_REVIEW_CONFIG_REQUIRED", "AI审稿模型不可用");
    await paidGuard(lease);
    const claimed = await fenced(
      lease,
      async (tx) =>
        tx.$executeRaw`UPDATE "SvRunStep" SET output=${JSON.stringify({ reviewSubmitted: true, scriptHash: version.contentHash, scriptVersionId: version.id })}::jsonb WHERE id=${step.id} AND "runId"=${run.id} AND status='SUBMITTING' AND output IS NULL AND "settledAt" IS NULL`
    );
    invariant(
      claimed === 1,
      409,
      "SCRIPT_REVIEW_UNKNOWN",
      "原审核已提交或状态已变化，不能重复调用，请核对原回执"
    );
    const response = await chatCompletion(
      [
        {
          role: "system",
          content: buildScriptReviewPrompt(
            script,
            (
              plan.snapshot as
                | { memeEvidence?: MemeDirectionEvidence }
                | undefined
            )?.memeEvidence
          ),
        },
        {
          role: "user",
          content:
            "请独立审核上述待审引用JSON，逐项检查实际内容，返回六维审稿JSON。",
        },
      ],
      {
        config,
        temperature: 0.2,
        maxTokens: 4000,
        timeoutMs: 180000,
        disableRetries: true,
      }
    );
    let review: unknown;
    try {
      review = parseScriptInput(response);
    } catch {
      await fenced(lease, async (tx) => {
        await tx.svRunStep.update({
          where: { id: step.id },
          data: {
            output: json({
              scriptHash: version.contentHash,
              scriptVersionId: version.id,
              rawReview: response.slice(0, 24000),
            }),
          },
        });
      });
      throw new SvError(
        422,
        "SCRIPT_REVIEW_INVALID",
        "AI审稿报告不是有效JSON，已保留结果；未开始生图"
      );
    }
    const output = {
      planHash: run.planHash,
      snapshotHash: stableHash(plan.snapshot ?? null),
      scriptHash: version.contentHash,
      scriptVersionId: version.id,
      review,
      model: config.model,
    };
    await fenced(lease, async (tx) => {
      await tx.svRunStep.update({
        where: { id: step.id },
        data: { output: json(output) },
      });
    });
    assertScriptReview(script, review);
    await finishStep(lease, step.id, output, 0);
    return "completed" as const;
  }
  if (["IMAGE", "VIDEO", "TTS"].includes(step.kind)) {
    const currentVersion = await prisma.svScriptVersion.findFirst({
      where: {
        id: run.scriptVersionId!,
        userId: lease.userId,
        videoId: run.videoId,
      },
    });
    const reviewed = run.steps.find((s) => s.kind === "REVIEW");
    const result = reviewed?.output as {
      planHash?: string;
      snapshotHash?: string;
      scriptHash?: string;
      scriptVersionId?: string;
      review?: unknown;
    } | null;
    invariant(
      reviewed?.status === "COMPLETED" &&
        currentVersion &&
        currentVersion.contentHash === plan.scriptHash &&
        stableHash(currentVersion.content) === currentVersion.contentHash &&
        result?.planHash === run.planHash &&
        result?.snapshotHash === stableHash(plan.snapshot ?? null) &&
        result?.scriptHash === plan.scriptHash &&
        result?.scriptVersionId === run.scriptVersionId,
      409,
      "SCRIPT_REVIEW_REQUIRED",
      "当前脚本尚未通过AI审核，不能开始生成素材"
    );
    assertScriptReview(
      { shots: plan.sceneMap.map((s) => ({ key: s.key })) },
      result.review
    );
  }
  if (["IMAGE", "VIDEO"].includes(step.kind)) {
    await paidGuard(lease);
    const options = {
      operationKey: step.operationKey,
      shortVideoParent: { runId: run.id, leaseToken: lease.token },
      maxCost: step.estimatedCredits,
      disableRetries: true,
      awaitCompletion: true,
      beforeUpstream: async () => {
        await paidGuard(lease);
        const current = await ownedRun(lease.userId, lease.runId);
        await validatePlan(lease.userId, current, true);
        await verifyScenes(prisma, current, plan);
      },
      onTaskCreated: (id: string) => bindTask(lease, step.id, id),
    };
    if (step.kind === "IMAGE") {
      let referenceImage: string | undefined;
      let referenceArtifactIdentity: string | undefined;
      if (typeof input.referenceStepKey === "string") {
        const anchor = run.steps.find(
          (s) =>
            s.key === input.referenceStepKey &&
            s.kind === "IMAGE" &&
            s.status === "COMPLETED"
        );
        const refId = (anchor?.output as { artifactId?: string } | null)
          ?.artifactId;
        invariant(
          anchor && refId,
          409,
          "REFERENCE_NOT_READY",
          "前序角色参考图尚未就绪"
        );
        const reference = await prisma.svArtifact.findFirst({
          where: {
            id: refId,
            userId: lease.userId,
            videoId: run.videoId,
            runId: run.id,
            operationKey: anchor.operationKey,
            kind: "IMAGE",
            verifiedAt: { not: null },
            archivedAt: null,
          },
        });
        invariant(reference, 409, "ARTIFACT_SCOPE", "角色参考图不属于本次任务");
        referenceImage = await storageAccess(artifactIdentity(reference));
        referenceArtifactIdentity = `${reference.id}:${reference.sha256}`;
      }
      await submitImageJob(
        lease.userId,
        {
          projectId: run.video.projectId!,
          sceneId: String(input.sceneId),
          prompt: String(input.prompt),
          aspectRatio: "9:16",
          imageConfigId: String(input.configId),
          count: 1,
          ...(referenceImage ? { referenceImage } : {}),
        },
        {
          ...options,
          ...(referenceArtifactIdentity ? { referenceArtifactIdentity } : {}),
          expectedSceneImageUrl: null,
        }
      );
    } else {
      const scene = await prisma.scene.findFirstOrThrow({
        where: { id: String(input.sceneId), project: { userId: lease.userId } },
      });
      invariant(scene.imageUrl, 409, "IMAGE_REQUIRED", "请先生成图片");
      await submitVideoJob(
        lease.userId,
        {
          projectId: run.video.projectId!,
          sceneId: scene.id,
          imageUrl: scene.imageUrl,
          prompt: String(input.prompt),
          duration: Number(input.duration),
          aspectRatio: "9:16",
          videoConfigId: String(input.configId),
        },
        { ...options, expectedVideoUrl: null }
      );
    }
    const latest = await prisma.svRunStep.findUniqueOrThrow({
      where: { id: step.id },
    });
    return reconcileGeneration(lease, latest);
  }
  if (step.kind === "SCRIPT") {
    const config = await getUserLLMConfig(lease.userId, plan.configIds.LLM);
    invariant(config, 409, "CONFIG_UNAVAILABLE", "文字配置不可用");
    await paidGuard(lease);
    const shape = {
      schemaVersion: 1,
      title: "标题",
      hook: "钩子",
      premise: "设定",
      targetDurationSec: 20,
      aspectRatio: "9:16",
      characters: [{ key: "c1", name: "原创角色", appearance: "外观" }],
      shots: [
        {
          key: "s1",
          durationSec: 10,
          description: "画面",
          imagePrompt: "生图描述",
          videoPrompt: "视频动作",
          dialogue: "",
          narration: "",
          subtitle: "",
          characterKeys: ["c1"],
        },
        {
          key: "s2",
          durationSec: 10,
          description: "反转画面",
          imagePrompt: "生图描述",
          videoPrompt: "动作",
          dialogue: "",
          narration: "",
          subtitle: "",
          characterKeys: ["c1"],
        },
      ],
      ending: "反转",
      suggestedCaption: "文案",
      hashtags: ["原创"],
    };
    const scienceSkills = (
      plan.snapshot as { scienceSkills?: unknown } | undefined
    )?.scienceSkills;
    if (scienceSkills !== undefined) SkillSnapshotZ.parse(scienceSkills);
    const skillDirection = scienceSkills
      ? `\n${SHORT_VIDEO_SKILL_DIRECTION}`
      : "";
    const response = await chatCompletion(
      [
        {
          role: "system",
          content:
            (plan.renderMode === "motion"
              ? buildScriptDirection("motion") +
                "\n" +
                buildMemeDirectionPrompt(
                  (
                    plan.snapshot as
                      | { memeEvidence?: MemeDirectionEvidence }
                      | undefined
                  )?.memeEvidence
                )
              : `${buildScriptDirection("video")}\n1—12镜，每镜1—15秒，总时长15—30秒，与targetDurationSec一致；角色引用有效。形状：${JSON.stringify(shape)}`) +
            skillDirection,
        },
        { role: "user", content: JSON.stringify(plan.snapshot) },
      ],
      { config, maxTokens: 7000, timeoutMs: 90000 }
    );
    const content = ScriptZ.parse(parseScriptInput(response));
    try {
      validateDirectedScript(content, plan.renderMode);
      if (plan.renderMode === "motion")
        assertMemeDirection(
          content,
          (
            plan.snapshot as
              | { memeEvidence?: MemeDirectionEvidence }
              | undefined
          )?.memeEvidence
        );
      if (plan.renderMode === "motion")
        assertTrendBinding(
          content.trendContext,
          (plan.snapshot as { selectedTrend?: SelectedTrend } | undefined)
            ?.selectedTrend
        );
    } catch (error) {
      if (error instanceof SvError)
        await fenced(lease, async (tx) => {
          await tx.svRunStep.update({
            where: { id: step.id },
            data: {
              output: json({
                reviewRequired: true,
                rejectedScript: content,
                rejectionCode: error.code,
              }),
            },
          });
        });
      throw error;
    }
    await fenced(lease, async (tx, current) => {
      invariant(
        current.video.version === plan.videoVersion,
        409,
        "VIDEO_CHANGED",
        "作品已变化，脚本结果需核对"
      );
      const script = await insertScript(
        tx,
        lease.userId,
        current.videoId,
        content,
        { runId: run.id, snapshot: plan.snapshot },
        "MODEL",
        plan.models[0]
      );
      await tx.svRun.update({
        where: { id: run.id },
        data: { scriptVersionId: script.id, version: { increment: 1 } },
      });
      await tx.svRunStep.update({
        where: { id: step.id },
        data: {
          status: "COMPLETED",
          actualCredits: 0,
          settledAt: new Date(),
          completedAt: new Date(),
          output: { scriptVersionId: script.id },
        },
      });
    });
    return "completed" as const;
  }
  if (step.kind === "TTS") {
    const config = await getUserTTSConfig(lease.userId, String(input.configId));
    invariant(config, 409, "CONFIG_UNAVAILABLE", "语音配置不可用");
    await paidGuard(lease);
    const bytes = await synthesizeSpeech({
      text: String(input.text),
      ...(typeof input.voiceId === "string" ? { voiceId: input.voiceId } : {}),
      ...(typeof input.speed === "number" ? { speed: input.speed } : {}),
      config,
    });
    await withMediaTemp(async (dir) => {
      const file = path.join(dir, "speech.audio");
      await writeFile(file, bytes);
      await persistArtifact(
        lease.userId,
        run.videoId,
        file,
        "AUDIO",
        { runId: run.id, operationKey: step.operationKey },
        async (tx, artifactId) => {
          await runLock(tx, run.id);
          const current = await ownedRun(lease.userId, run.id, tx);
          invariant(
            current.leaseToken === lease.token &&
              current.leaseUntil &&
              current.leaseUntil > new Date(),
            409,
            "LEASE_LOST",
            "执行租约失效"
          );
          const savedStep = current.steps.find((s) => s.id === step.id)!;
          if (savedStep.settledAt) return;
          const artifact = await tx.svArtifact.findUniqueOrThrow({
            where: { id: artifactId },
          });
          const url = await storageAccess(artifactIdentity(artifact));
          const changed = await tx.scene.updateMany({
            where: {
              id: String(input.sceneId),
              projectId: run.video.projectId!,
              audioUrl: null,
            },
            data: { audioUrl: url, audioStatus: "COMPLETED" },
          });
          if (step.estimatedCredits > 0)
            await chargeCredits(tx, {
              userId: lease.userId,
              amount: step.estimatedCredits,
              type: "GENERATE_TTS",
              source: "short-video:tts",
              sourceId: step.id,
            });
          await tx.svRunStep.update({
            where: { id: step.id },
            data: {
              status: "COMPLETED",
              actualCredits: step.estimatedCredits,
              settledAt: new Date(),
              completedAt: new Date(),
              output: { artifactId, url, conflict: !changed.count },
            },
          });
          await tx.svRun.update({
            where: { id: run.id },
            data: {
              spentCredits: { increment: step.estimatedCredits },
              reservedCredits: { decrement: step.estimatedCredits },
              ...(!changed.count
                ? {
                    status: "PAUSED",
                    errorCode: "ASSET_CHANGED",
                    errorSummary: "配音结果已保留，用户素材未覆盖",
                  }
                : {}),
            },
          });
        }
      );
    });
    return "completed" as const;
  }
  const artifactIds = run.steps.flatMap((s) => {
    const out = s.output as Record<string, unknown> | null;
    return typeof out?.artifactId === "string" ? [out.artifactId] : [];
  });
  const sourceBytes = (
    await prisma.svArtifact.findMany({
      where: { id: { in: artifactIds }, userId: lease.userId },
      select: { bytes: true },
    })
  ).reduce((n, a) => n + Number(a.bytes), 0);
  const artifact = await withMediaTemp(
    async (dir) => {
      const scenes = [];
      const sceneEffects = [];
      const allowedFiles = new Set<string>();
      const isMotion = plan.renderMode === "motion";
      const directedMotion =
        isMotion && plan.sceneMap.some((shot) => shot.visualState);
      const audioOptions = directedMotion
        ? buildMotionAudioOptions(plan.sceneMap)
        : null;
      const materializeStep = async (
        sourceStep: SvRunStep | undefined,
        kind: "IMAGE" | "VIDEO" | "AUDIO",
        destination: string
      ) => {
        const output = sourceStep?.output as Record<string, unknown> | null;
        invariant(
          sourceStep?.status === "COMPLETED" &&
            typeof output?.artifactId === "string",
          409,
          "ARTIFACT_SCOPE",
          "合成步骤缺少已完成的素材凭证"
        );
        // 不使用Scene当前URL；只消费本轮、当前作品、已验证且未归档的素材。
        const artifact = await prisma.svArtifact.findFirst({
          where: {
            id: output.artifactId as string,
            userId: lease.userId,
            videoId: run.videoId,
            runId: run.id,
            operationKey: sourceStep.operationKey,
            kind,
            verifiedAt: { not: null },
            archivedAt: null,
          },
        });
        invariant(
          artifact,
          409,
          "ARTIFACT_SCOPE",
          "合成素材凭证不属于当前步骤"
        );
        await materializeArtifact(lease.userId, artifact.id, destination);
        return artifact;
      };
      for (const [index, mapped] of plan.sceneMap.entries()) {
        const visualStep = run.steps.find(
          (s) =>
            s.kind === (isMotion ? "IMAGE" : "VIDEO") &&
            (s.input as Record<string, unknown>).sceneId === mapped.sceneId
        );
        const audioStep = run.steps.find(
          (s) =>
            s.kind === "TTS" &&
            (s.input as Record<string, unknown>).sceneId === mapped.sceneId
        );
        const visualPath = path.join(
          dir,
          isMotion ? `image-${index}.img` : `video-${index}.mp4`
        );
        const visual = await materializeStep(
          visualStep,
          isMotion ? "IMAGE" : "VIDEO",
          visualPath
        );
        let audioPath: string | undefined;
        if (audioStep) {
          audioPath = path.join(dir, `audio-${index}.mp3`);
          await materializeStep(audioStep, "AUDIO", audioPath);
        }
        allowedFiles.add(visualPath);
        if (audioPath) allowedFiles.add(audioPath);
        const direction = buildMotionSceneDirection(
          mapped,
          index,
          plan.sceneMap.length
        );
        if (directedMotion)
          sceneEffects.push({
            sceneId: mapped.sceneId,
            motion: direction.motion,
            impact: direction.impact,
          });
        scenes.push({
          id: mapped.sceneId,
          order: index,
          duration: isMotion
            ? mapped.duration
            : (visual.durationMs || mapped.duration * 1000) / 1000,
          ...(isMotion ? { imageUrl: visualPath } : { videoUrl: visualPath }),
          audioUrl: audioPath,
          ...(mapped.speechStartSec !== undefined
            ? { speechStartSec: mapped.speechStartSec }
            : {}),
          subtitleText: mapped.subtitle,
          dialogue: mapped.dialogue,
          narration: mapped.narration,
          cameraMovement: directedMotion ? direction.cameraMovement : "static",
        });
      }
      return synthesizeVideoToPath(
        scenes,
        {
          format: "mp4",
          quality: "720p",
          aspectRatio: "9:16",
          includeAudio: plan.ttsEnabled,
          includeSubtitles: true,
          ...(directedMotion
            ? {
                sceneEffects,
                subtitleStyle: MOTION_COMIC_SUBTITLE_STYLE,
                clipConcurrency: 1 as const,
                clipQuality: "720p" as const,
              }
            : {}),
          transitions: scenes
            .slice(1)
            .map(() => ({ type: "none" as const, duration: 0 })),
          autoBgmSegments: false,
          ...(audioOptions || {}),
        },
        (file) =>
          persistArtifact(lease.userId, run.videoId, file, "VIDEO", {
            runId: run.id,
            operationKey: step.operationKey,
          }),
        undefined,
        async (source, name, destination) => {
          // 仅固定内置音乐/音效可映射public；不信任模型提供的URL或任意文件路径。
          let asset: string | null = null;
          if (directedMotion) {
            try {
              asset = trustedMotionAudioAssetPathname(new URL(source).pathname);
            } catch {
              asset = trustedMotionAudioAssetPathname(source);
            }
          }
          if (asset) {
            const target = path.join(destination, name);
            await copyFile(
              path.join(process.cwd(), "public", asset.slice(1)),
              target
            );
            return target;
          }
          invariant(
            allowedFiles.has(source),
            409,
            "UNTRUSTED_MEDIA",
            "合成素材路径不在已验证清单"
          );
          const target = path.join(destination, name);
          await copyFile(source, target);
          return target;
        }
      );
    },
    sourceBytes * 3 + 256 * 1024 * 1024
  );
  await finishStep(lease, step.id, { artifactId: artifact.id }, 0);
  return "completed" as const;
}
export async function settleRunCompletion(lease: RunLease) {
  await fenced(lease, async (tx, run) => {
    if (
      ["COMPLETED", "STOPPED"].includes(run.status) ||
      !run.steps.every((s) => s.status === "COMPLETED")
    )
      return;
    const plan = PlanZ.parse(run.plan);
    const composed = run.steps.find((s) => s.kind === "COMPOSE");
    if (composed) {
      const id = String(
        (composed.output as Record<string, unknown>).artifactId
      );
      const changed = await tx.svVideo.updateMany({
        where: { id: run.videoId, version: plan.videoVersion },
        data: { currentArtifactId: id, version: { increment: 1 } },
      });
      if (!changed.count) {
        await tx.svRun.update({
          where: { id: run.id },
          data: {
            status: "PAUSED",
            errorCode: "VIDEO_CHANGED",
            errorSummary: "成片已保留，作品变更未被覆盖",
          },
        });
        return;
      }
    }
    await tx.svRun.update({
      where: { id: run.id },
      data: {
        status: run.stopRequestedAt ? "STOPPED" : "COMPLETED",
        completedAt: new Date(),
        version: { increment: 1 },
        errorCode: null,
        errorSummary: null,
      },
    });
  });
}
