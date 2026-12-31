import { auth } from "@/lib/auth";
import { getSystemConfig } from "@/lib/system-config";
import { getUserTTSConfig } from "@/lib/ai-config";
import { prisma } from "@/lib/prisma";
import { synthesizeSpeech } from "@/services/ai";
// 旁白 + 对白双段合成后拼接（与一键 workflow 的 synthesizeSceneAudio 同源）
import { concatAudioBuffers } from "@/services/video-synthesis";
import { uploadFile } from "@/services/storage";
import { NextRequest, NextResponse } from "next/server";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { chargeCredits } from "@/lib/credits";

import { createLogger } from "@/lib/logger";
import { runWithGenerationSlot } from "@/lib/generation-concurrency";
import {
  normalizeVoiceFamily,
  resolveDialogueVoiceId,
  resolveNarratorVoiceId,
} from "@/lib/tts-voice";
import { applyEmotionSpeed, NARRATION_SPEED_FACTOR } from "@/lib/tts-emotion";
import { z } from "zod";
import { resolveStoryboardVoice } from "@/services/video-storyboard";
const log = createLogger("api:generate:tts");

// TTS 成本：每100字 2积分

/**
 * 配音文本类型：对白（角色声线）/ 旁白（说书人独立声线）。
 *
 * 此前本路由不区分二者，旁白一律走角色声线解析 → 旁白与角色对白同声（说书人
 * 断链），而一键 workflow 早已用 resolveNarratorVoiceId 区分。缺省 "dialogue"
 * 保持旧调用方行为不变（向后兼容）。
 */
const ttsKindSchema = z.enum(["dialogue", "narration"]).optional();

export async function POST(request: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 在事务闭包内 TS 会丢失对 userId 的收窄，提前固化为局部常量
    const userId = session.user.id;

    // 应用限流
    const rateLimitResult = await rateLimiters.audioGeneration(request, userId);
    if (!rateLimitResult.success) {
      return NextResponse.json(
        {
          error: "请求过于频繁，请稍后再试",
          retryAfter: rateLimitResult.retryAfter,
        },
        { status: 429, headers: rateLimitHeaders(rateLimitResult) }
      );
    }

    // 注：原 returnUrl=false（直接返回音频 buffer）分支随异步化移除——
    // 全代码库无调用方使用；异步模式统一落盘后经轮询返回 audioUrl。
    const body = await request.json();
    const {
      text,
      voiceId: voiceIdFromBody,
      characterId,
      speed,
      projectId,
      sceneId,
      ttsConfigId,
    } = body;

    /*
     * 旁白 + 对白双段合成（与一键 workflow 的 synthesizeSceneAudio 对等）。
     *
     * 手动路径此前是 `text = dialogue || narration` 二选一：分镜同时有旁白和对白
     * 时旁白被整段丢弃，且与 workflow 的「两段都合成并 concat」行为不一致。
     * 客户端现在改传 narrationText / dialogueText；两者都有 → 旁白（说书人声线）
     * 在前、对白（角色声线）在后，分别合成后 concatAudioBuffers 拼成单条音轨。
     *
     * 向后兼容：不传这两个字段的旧调用方（或只有其一）走原 text + kind 单段路径，
     * 行为完全不变。
     */
    const narrationText =
      typeof body.narrationText === "string" ? body.narrationText.trim() : "";
    const dialogueText =
      typeof body.dialogueText === "string" ? body.dialogueText.trim() : "";
    const isDualSegment = Boolean(narrationText && dialogueText);

    // 文本类型：非法值直接 400（不静默降级成对白，否则旁白又会用回角色声线）
    const kindParsed = ttsKindSchema.safeParse(body.kind);
    if (!kindParsed.success) {
      return NextResponse.json(
        { error: "kind 参数非法（仅支持 dialogue / narration）" },
        { status: 400 }
      );
    }
    const kind = kindParsed.data ?? "dialogue";

    // 提前解析激活 TTS 配置：既供下方角色声线跨厂商防污染判定（A4），也直接
    // 复用到后台 run，避免二次查询。缺失时 protocol 视为空家族。
    const ttsConfig = await getUserTTSConfig(userId, ttsConfigId);
    const activeFamily = normalizeVoiceFamily(ttsConfig?.protocol);
    // 资产试听显式绑定所选音色的模型家族，避免用其他厂商合成或扣费。
    if (body.voiceProvider !== undefined) {
      const expectedFamily =
        typeof body.voiceProvider === "string" &&
        normalizeVoiceFamily(body.voiceProvider);
      if (!expectedFamily || expectedFamily !== activeFamily) {
        return NextResponse.json(
          {
            error: `当前语音模型与所选音色不兼容，请在模型设置中启用${expectedFamily === "fish-audio" ? " Fish Audio " : "火山"}语音后重试。`,
          },
          { status: 400 }
        );
      }
    }

    /*
     * voiceId 解析顺序：
     *   1) 请求显式传入的 voiceId（最高优先级，向后兼容）；
     *   2) kind==="narration" → 说书人独立声线（resolveNarratorVoiceId）：旁白不
     *      与角色对白同声；非火山家族返回 undefined 走 provider 默认（见下方）；
     *   3) kind==="dialogue" 时根据 characterId 查 Character.voiceId（让同一角色跨
     *      场景音色稳定），但须与激活 TTS 配置同厂商——跨厂商防污染（A4）；
     *   4) 兜底 "default"（由 provider 适配器各自映射到默认音色）。
     */
    let voiceId: string | undefined = voiceIdFromBody;

    // 旁白声线（与一键 workflow 的 synthesizeSceneAudio 同源）：此前本路由只认
    // 对白声线，旁白被当对白解析成角色声线 → 手动路径旁白与角色同声（说书人断链）。
    // 非火山家族无可靠预置旁白声线，返回 undefined 落到下方 "default"。
    if (!voiceId && kind === "narration") {
      voiceId = resolveNarratorVoiceId(activeFamily);
    }

    // 对白：查角色声线。旁白不进此分支——旁白用说书人声线，与场景选中角色无关。
    if (
      !voiceId &&
      kind === "dialogue" &&
      typeof characterId === "string" &&
      characterId
    ) {
      const character = await prisma.character.findUnique({
        where: { id: characterId },
        select: { voiceId: true, voiceProvider: true, userId: true },
      });
      if (character && character.userId === userId && character.voiceId) {
        // 跨厂商防污染（A4）：VOICE_PRESETS 的 voiceId 全是火山专用串，若激活
        // TTS 是 ElevenLabs / GPT-SoVITS，原样传火山 voiceId 会被目标 provider
        // 当作未知声线（报错或跑偏）。resolveDialogueVoiceId 仅在角色声线家族与
        // 激活配置家族匹配时返回角色 voiceId，否则 undefined 回落 provider 默认。
        const resolved = resolveDialogueVoiceId({
          characterVoiceId: character.voiceId,
          characterVoiceProvider: character.voiceProvider,
          activeFamily,
        });
        if (resolved) {
          voiceId = resolved;
        } else {
          log.warn(
            "角色声线与激活 TTS 配置厂商不一致，忽略角色 voiceId 回落默认声线",
            {
              characterId,
              charFamily:
                normalizeVoiceFamily(character.voiceProvider) || "(unknown)",
              activeFamily: activeFamily || "(unknown)",
              droppedVoiceId: character.voiceId,
            }
          );
        }
      }
    }
    if (!voiceId) {
      voiceId = "default";
    }

    /*
     * 双段模式下 voiceId 的语义拆分：
     *   - 上面解析出的 voiceId 用于【对白段】（走 kind="dialogue" 的角色声线分支，
     *     客户端在双段模式必须传 kind="dialogue"）；
     *   - 旁白段单独解析说书人声线（与 workflow 的 narratorVoiceId 同源）。
     * 显式 voiceIdFromBody 优先级最高，两段都用它（用户手钉声线的语义不变）。
     */
    const narrationVoiceId = isDualSegment
      ? (voiceIdFromBody ?? resolveNarratorVoiceId(activeFamily) ?? "default")
      : voiceId;

    if (!text) {
      return NextResponse.json({ error: "Text is required" }, { status: 400 });
    }

    // 文本长度上限：单次合成最多 5000 字。无上限时超大文本会送 provider 并
    // 落盘，既放大成本又占资源（与 script/parse 的 10000 字拦截同类防护）。
    const TTS_MAX_CHARS = 5000;
    if (typeof text !== "string" || text.length > TTS_MAX_CHARS) {
      return NextResponse.json(
        { error: `配音文本过长（最多 ${TTS_MAX_CHARS} 字）` },
        { status: 400 }
      );
    }

    // 计算成本；每 100 字单价走系统配置（后台可调）
    const charCount = text.length;
    const ttsRate = await getSystemConfig("COST_TTS_PER_100_CHARS");
    const cost = Math.ceil(charCount / 100) * ttsRate;

    // 检查积分
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { credits: true },
    });

    if (!user || user.credits < cost) {
      return NextResponse.json(
        {
          error: "Insufficient credits",
          required: cost,
          current: user?.credits ?? 0,
        },
        { status: 400 }
      );
    }

    // IDOR 防护：校验 sceneId 归属当前用户（security-cost P0-1）。
    // 同查取分镜情绪（批3）：情绪由 DB 服务端读取（不信客户端），供 TTS 情绪化合成。
    let sceneEmotion: string | undefined;
    if (sceneId) {
      const ownsScene = await prisma.scene.findFirst({
        where: { id: sceneId, project: { userId } },
        select: { id: true, emotion: true },
      });
      if (!ownsScene) {
        return NextResponse.json({ error: "Scene not found" }, { status: 404 });
      }
      sceneEmotion = ownsScene.emotion ?? undefined;
      if (
        !voiceIdFromBody &&
        kind === "dialogue" &&
        typeof sceneId === "string" &&
        typeof projectId === "string"
      ) {
        const voice = await resolveStoryboardVoice(userId, projectId, sceneId);
        if (voice) {
          const resolved = resolveDialogueVoiceId({
            characterVoiceId: voice.id,
            characterVoiceProvider: voice.provider,
            activeFamily,
          });
          if (!resolved)
            return NextResponse.json(
              {
                error:
                  "本镜角色音色与当前配音模型不匹配，请切换到该音色的配音服务。",
              },
              { status: 409 }
            );
          voiceId = resolved;
        }
      }
    }

    // 如果有场景ID，先更新状态为处理中
    if (projectId && sceneId) {
      await prisma.scene.updateMany({
        where: { id: sceneId },
        data: { audioStatus: "PROCESSING" },
      });
    }

    // 创建生成任务记录（input.userId 供轮询端点做归属校验，同 script/parse 模式）
    const task = await prisma.generationTask.create({
      data: {
        type: "AUDIO_GENERATE",
        status: "PROCESSING",
        input: {
          userId,
          text,
          voiceId,
          speed,
          kind,
          ...(ttsConfig?.model && {
            model: ttsConfig.model,
            protocol: ttsConfig.protocol,
          }),
        },
        projectId,
        sceneId,
        cost,
      },
    });

    // 异步化（2026-07-04）：合成主体 fire-and-forget 后台执行，POST 立即
    // 返回 taskId，客户端轮询 GET /api/generate/tasks/[taskId] 取结果。
    // 扣费语义不变：成功后事务内扣费。
    const run = async () => {
      try {
        // TTS 配置已在上方解析并用于跨厂商防污染判定，此处直接复用（避免二次查询）
        // 调用 TTS 服务。双段模式（旁白 + 对白都在）分别合成后拼接，
        // 与一键 workflow 的 synthesizeSceneAudio 完全对等：旁白（说书人声线）
        // 在前、对白（角色声线）在后；单段模式行为不变。
        // 表演分层（与 workflow 的 synthesizeSceneAudio 对等）：
        // 旁白恒中性 + 慢 5%（说书人不跟角色情绪走）；对白按情绪调速。
        const audioBuffer = isDualSegment
          ? await concatAudioBuffers([
              await synthesizeSpeech({
                text: narrationText,
                voiceId: narrationVoiceId,
                speed: speed * NARRATION_SPEED_FACTOR,
                config: ttsConfig ?? undefined,
              }),
              await synthesizeSpeech({
                text: dialogueText,
                voiceId,
                speed: applyEmotionSpeed(speed, sceneEmotion),
                emotion: sceneEmotion,
                config: ttsConfig ?? undefined,
              }),
            ])
          : // 单段模式按 kind 判定语义：narration 走旁白参数，dialogue 走情绪语速
            await synthesizeSpeech({
              text,
              voiceId,
              speed:
                kind === "narration"
                  ? speed * NARRATION_SPEED_FACTOR
                  : applyEmotionSpeed(speed, sceneEmotion),
              emotion: kind === "narration" ? undefined : sceneEmotion,
              config: ttsConfig ?? undefined,
            });

        // 落盘：走 uploadFile 统一门面（R2 已配走云存储 / 未配降级本地盘
        // public/uploads），不再因缺 R2 而丢弃音频致哑片。
        const audioUrl = await uploadFile(audioBuffer, {
          fileName: `tts_${Date.now()}.mp3`,
          contentType: "audio/mpeg",
          fileType: "audio",
          userId,
          projectId,
        });

        // R1：将「任务完成 + 场景更新 + 扣费」包进同一事务，保证原子性。
        // chargeCredits 内部会在事务里再次校验余额并记录积分流水，
        // 余额不足会抛错并自动回滚 task/scene 的本次写入。
        // R2：扣费时机为「生成成功后」，失败路径（catch）下用户从未被扣，无需退款。
        await prisma.$transaction(async (tx) => {
          // 更新任务状态
          await tx.generationTask.update({
            where: { id: task.id },
            data: {
              status: "COMPLETED",
              // output 即轮询端点透传给客户端的 result，保持与原同步响应同形
              output: { audioUrl, cost, charCount },
              completedAt: new Date(),
            },
          });

          // 如果有场景ID，更新场景
          if (projectId && sceneId && audioUrl) {
            await tx.scene.updateMany({
              where: { id: sceneId },
              data: { audioUrl, audioStatus: "COMPLETED" },
            });
          }

          // 扣减积分（事务内扣费+记流水+余额校验）
          await chargeCredits(tx, {
            userId,
            amount: cost,
            type: "GENERATE_TTS",
            source: "generate:tts",
            sourceId: task.id,
            note: sceneId
              ? `场景 ${sceneId} 语音合成（${charCount} 字）`
              : `语音合成（${charCount} 字）`,
          });
        });
      } catch (error) {
        // 更新任务状态为失败（后台任务不再向 HTTP 层抛错，落库供轮询读取）
        await prisma.generationTask.update({
          where: { id: task.id },
          data: {
            status: "FAILED",
            error: error instanceof Error ? error.message : "Unknown error",
            completedAt: new Date(),
          },
        });

        // 如果有场景ID，更新场景状态
        if (projectId && sceneId) {
          await prisma.scene.updateMany({
            where: { id: sceneId },
            data: { audioStatus: "FAILED" },
          });
        }

        log.error("TTS task failed:", error);
      }
    };

    // 进并发闸执行（同 video/image，防单进程连接池被打爆）
    void runWithGenerationSlot(`tts:${task.id}`, run).catch((err) =>
      log.error("TTS task runner crashed:", err)
    );

    return NextResponse.json(
      { taskId: task.id, cost, charCount },
      {
        status: 202,
      }
    );
  } catch (error) {
    log.error("TTS error:", error);
    return NextResponse.json(
      { error: "Failed to synthesize speech" },
      { status: 500 }
    );
  }
}
