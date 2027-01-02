import { describe, expect, it } from "vitest";
import { pilot } from "../fixtures/muse-performance";
import { museTaskCards } from "@/lib/muse-task-planner";
import { prepareDirectorCard } from "@/lib/director-preparation";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import { videoBoardInputCheck } from "@/lib/video-board-generation";
import { videoPromptProfile } from "@/lib/video-prompt-profiles";
import type { VideoBoardCard } from "@/lib/video-board";

function unit(): VideoBoardCard {
  const card = pilot().cards[0];
  card.title = "片段";
  card.references.forEach((r, n) => (r.alias = "@参考-" + n));
  return museTaskCards(prepareDirectorCard(card).card, false, true)[0];
}
const line = "哥，妈手术费三万，你去交吧。";

describe("按视频通道翻译提示词", () => {
  it("同一张卡切换通道，台词不变，写法各用各的", () => {
    const card = unit();
    const muse = compileVideoBoardCardPrompt(card, "muse2api");
    const seedance = compileVideoBoardCardPrompt(card, "jimeng-cli");
    const frame = compileVideoBoardCardPrompt(
      { ...card, startImageReferenceId: card.references[0].id },
      "kling"
    );
    for (const { submissionPrompt } of [muse, seedance, frame])
      expect(submissionPrompt.split(line)).toHaveLength(2);
    expect(muse.submissionPrompt).toContain("兰（@Image2 ）");

    expect(seedance.compilerVersion).toBe("video-board-seedance-v1");
    expect(seedance.submissionPrompt).toMatch(
      /^参考图：\[图1\] 是兰，保持长相、发型和服装；\[图2\] 是场景room/u
    );
    expect(seedance.submissionPrompt).toMatch(
      /【镜头序列】\n镜头 1（约 5 秒）：近景/u
    );
    expect(seedance.submissionPrompt).toContain("兰（[图1]）");
    expect(seedance.submissionPrompt).not.toMatch(/@|用途/u);

    expect(frame.compilerVersion).toBe("video-board-frame-v1");
    expect(frame.attachments).toHaveLength(1);
    expect(frame.submissionPrompt).toMatch(/^从起始画面开始/u);
    expect(frame.submissionPrompt).not.toMatch(/@|\[图|参考图|近景/u);
    // Runway 的正文上限是 1000 字。
    expect(frame.submissionPrompt.length).toBeLessThan(1000);
  });

  it("Muse 拍摄单元换到其他通道后能通过核对，没选起画图时给出提示", () => {
    const card = unit();
    const check = (c: VideoBoardCard, protocol: string, model: string) =>
      videoBoardInputCheck(c, compileVideoBoardCardPrompt(c, protocol), {
        protocol,
        model,
      });
    expect(check(card, "jimeng-cli", "seedance2.0_fast_vision")).toMatchObject({
      issue: null,
      images: 2,
      hasStart: false,
    });
    const started = { ...card, startImageReferenceId: card.references[0].id };
    expect(check(started, "kling", "kling-v3")).toMatchObject({
      issue: null,
      images: 1,
      hasStart: true,
    });
    expect(check(card, "kling", "kling-v3").issue).toContain("当开场画面");
    // Muse 仍自动补一张起画图。
    expect(check(card, "muse2api", "muse-video-2.0").images).toBe(3);
  });

  it("作者改过的正文保留原文，只换掉参考图部分", () => {
    const card = {
      ...unit(),
      generationPlan: undefined,
      direction: undefined,
      prompt: "本段资产：@参考-0 @参考-1\n@参考-0 推开门，说：“来了。”",
    };
    const seedance = compileVideoBoardCardPrompt(card, "jimeng-cli");
    expect(seedance.sourcePrompt).toBe(card.prompt);
    expect(seedance.submissionPrompt).toContain("[图1] 推开门");
    expect(seedance.submissionPrompt).toContain("说：“来了。”");
    const frame = compileVideoBoardCardPrompt(
      { ...card, startImageReferenceId: card.references[0].id },
      "runway"
    );
    expect(frame.sourcePrompt).toBe(card.prompt);
    expect(frame.submissionPrompt.trim()).toBe("兰 推开门，说：“来了。”");
  });

  it("前卡尾帧接续时只写接着演，同一输入重复编译结果相同", () => {
    const card = { ...unit(), predecessorCardId: "before" };
    const frame = compileVideoBoardCardPrompt(card, "kling");
    expect(frame.attachments).toEqual([]);
    expect(frame.submissionPrompt).toMatch(/^从上一段的最后画面接着演/u);
    expect(
      compileVideoBoardCardPrompt(JSON.parse(JSON.stringify(card)), "kling")
    ).toEqual(frame);
  });

  it("未知通道和多参考图的海螺沿用通用写法", () => {
    expect(videoPromptProfile("minimax2api")).toBeUndefined();
    expect(videoPromptProfile(undefined)).toBeUndefined();
    expect(
      compileVideoBoardCardPrompt(
        { ...unit(), generationPlan: undefined, direction: undefined },
        "minimax2api"
      ).compilerVersion
    ).toBe("video-board-mentions-v3");
  });
});
