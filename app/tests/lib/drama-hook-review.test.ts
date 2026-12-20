import { describe, expect, it } from "vitest";
import { buildDramaScriptUserPrompt } from "@/lib/prompts/agent-prompts/drama-script";
import { hookScript, hookVerdict } from "../fixtures/drama-hooks";
import {
  buildDramaHookFingerprint,
  hasCurrentPassingDramaHookReview,
  validateDramaHookPlan,
  validateDramaHookReview,
} from "@/lib/drama-hook-review";

const meta = { reviewedAt: "2026-12-03T12:00:00.000Z", model: "test-model" };

describe("短剧钩子计划和独立审核合同", () => {
  it.each([10, 90, 600])(
    "%s秒输出示例的计划绑定实际镜号，且原稿仍通过编剧schema",
    (durationSec) => {
      const prompt = buildDramaScriptUserPrompt({
        worldview: "测试世界观",
        durationSec,
      });
      const example = JSON.parse(prompt.split("输出格式：\n")[1]);
      expect(validateDramaHookPlan(example)).toEqual([]);
      expect(prompt).toContain("hookPlan");
    }
  );
  it("开场承诺、因果升级、本集兑现与新问题引用真实镜号", () => {
    expect(validateDramaHookPlan(hookScript())).toEqual([]);
    const review = validateDramaHookReview(hookScript(), hookVerdict(), meta);
    expect(review.status).toBe("PASS");
    expect(review.pass).toBe(true);
    expect(review.scope).toBe("script_text");
    expect(review.inputFingerprint).toBe(
      buildDramaHookFingerprint(hookScript())
    );
  });
  it.each([
    "missing",
    "duplicate",
    "wrong_ref",
    "wrong_quote",
    "wrong_field",
    "empty_evidence",
    "non_finite",
  ])("%s 审核信息绝不能通过", (kind) => {
    const verdict = hookVerdict();
    if (kind === "missing") verdict.dimensions.pop();
    if (kind === "duplicate") verdict.dimensions[4] = verdict.dimensions[0];
    if (kind === "wrong_ref") verdict.dimensions[0].evidence[0].sceneIndex = 99;
    if (kind === "wrong_quote")
      verdict.dimensions[0].evidence[0].quote = "她收回了所有欠款";
    if (kind === "wrong_field")
      verdict.dimensions[0].evidence[0].field = "dialogue";
    if (kind === "empty_evidence") verdict.dimensions[0].evidence = [];
    if (kind === "non_finite") verdict.dimensions[0].score = NaN;
    const review = validateDramaHookReview(hookScript(), verdict, meta);
    expect(review.status).toBe("UNKNOWN");
    expect(review.pass).toBe(false);
    expect(review.issues.length).toBeGreaterThan(0);
  });
  it("对白和旁白长度不阻断钩子计划及独立审核", () => {
    const script = hookScript();
    script.scenes[1].durationSec = 1;
    script.scenes[1].dialogue =
      "这里有昨天盖章的原始收据，请你先核对付款流水。";
    script.scenes[1].narration = "这笔欠款的付款日期和账本记录相差整整两周。";
    expect(validateDramaHookPlan(script)).toEqual([]);
    expect(validateDramaHookReview(script, hookVerdict(), meta).pass).toBe(
      true
    );
  });

  it("只有当前正文的完整独立结论才可复用，改稿立即失效", () => {
    const script = hookScript();
    expect(hasCurrentPassingDramaHookReview(script)).toBe(false);
    script.hookReview = validateDramaHookReview(script, hookVerdict(), meta);
    expect(hasCurrentPassingDramaHookReview(script)).toBe(true);
    script.scenes[2].actionBeat = "经办人没有收回封条，继续封门";
    expect(hasCurrentPassingDramaHookReview(script)).toBe(false);
  });

  it("只有钩子类型、没有兑现计划时不能视为合格", () => {
    const script = hookScript();
    delete script.hookPlan;
    expect(validateDramaHookPlan(script).length).toBeGreaterThan(0);
    expect(validateDramaHookReview(script, hookVerdict(), meta).status).toBe(
      "NEEDS_REVISION"
    );
  });
  it.each([
    "opening",
    "payoff",
    "ending",
    "escalation",
    "duplicate_scene",
    "bad_duration",
  ])("%s 无法落到实际脚本的计划不得通过", (kind) => {
    const script = hookScript();
    if (kind === "opening") script.hookPlan!.opening.sceneIndices = [2];
    if (kind === "payoff") script.hookPlan!.payoff.sceneIndices = [1];
    if (kind === "ending") script.hookPlan!.ending.sceneIndex = 3;
    if (kind === "escalation") script.hookPlan!.escalation[0].sceneIndex = 99;
    if (kind === "duplicate_scene") script.scenes[1].index = 1;
    if (kind === "bad_duration") script.scenes[1].durationSec = 0;
    expect(validateDramaHookPlan(script).length).toBeGreaterThan(0);
    expect(validateDramaHookReview(script, hookVerdict(), meta).pass).toBe(
      false
    );
  });
  it("兑现场景的引用不能用开场原文重复凑两条", () => {
    const verdict = hookVerdict();
    verdict.dimensions[2].evidence = [
      verdict.dimensions[2].evidence[0],
      verdict.dimensions[2].evidence[0],
    ];
    expect(validateDramaHookReview(hookScript(), verdict, meta).status).toBe(
      "UNKNOWN"
    );
  });
  it("新版结尾须给出结果之后的触发镜，独立审核通过时须引用该镜的实际动作或对白", () => {
    const script = hookScript();
    const ending = script.hookPlan!.ending;
    ending.triggerSceneIndex = 2;
    expect(validateDramaHookPlan(script)).toContain(
      "结尾触发镜须存在，并落在本集结果出现后或结果所在镜。"
    );
    ending.triggerSceneIndex = 5;
    script.scenes.splice(3, 0, {
      ...script.scenes[3],
      index: 5,
      actionBeat: "经办人见款项结清，转过账单让她确认收款账号",
    });
    expect(validateDramaHookPlan(script)).toEqual([]);
    const verdict = hookVerdict();
    expect(validateDramaHookReview(script, verdict, meta).status).toBe(
      "UNKNOWN"
    );
    verdict.dimensions[3].evidence.push({
      sceneIndex: 5,
      field: "actionBeat",
      quote: "转过账单让她确认收款账号",
    });
    expect(validateDramaHookReview(script, verdict, meta).status).toBe("PASS");
  });
  it("开场可见冲突不能仅凭对白引用证明", () => {
    const verdict = hookVerdict();
    verdict.dimensions[0].evidence = [
      { sceneIndex: 1, field: "dialogue", quote: "先看收据。" },
    ];
    expect(validateDramaHookReview(hookScript(), verdict, meta).pass).toBe(
      false
    );
  });
  it.each(["UNKNOWN", "NEEDS_REVISION"] as const)(
    "模型%s时不被总分或自报pass覆盖",
    (status) => {
      const verdict = { ...hookVerdict(), pass: true, status: "PASS" };
      verdict.dimensions[2].verdict = status;
      expect(validateDramaHookReview(hookScript(), verdict, meta).status).toBe(
        status
      );
    }
  );
  it("有完整证据但兑现评分不足时失败，不用其他维度平均掉问题", () => {
    const verdict = hookVerdict();
    verdict.dimensions[2].score = 30;
    expect(validateDramaHookReview(hookScript(), verdict, meta).status).toBe(
      "NEEDS_REVISION"
    );
  });
  it("正文、动作、时长或计划变化使旧审核指纹失效，附加审核结果不影响指纹", () => {
    const script = hookScript();
    const original = buildDramaHookFingerprint(script);
    script.hookReview = validateDramaHookReview(script, hookVerdict(), meta);
    expect(buildDramaHookFingerprint(script)).toBe(original);
    script.scenes[1].actionBeat += "，随后撕毁收据";
    expect(buildDramaHookFingerprint(script)).not.toBe(original);
    script.scenes[1].durationSec = 2;
    expect(buildDramaHookFingerprint(script)).not.toBe(original);
  });
  it("新冲突合同要求前三秒和不可逆结果按镜号落地", () => {
    const script = hookScript();
    script.hookPlan!.opening.firstThreeSeconds = {
      sceneIndices: [1],
      visibleGoal: "拿回收据",
      visibleObstacle: "经办人举起封条",
      visibleStake: "饭店马上被封",
      relationshipFact: "店主和经办人当面争执",
    };
    script.hookPlan!.conflictPlan = {
      actorGoals: [
        {
          character: "林秀兰",
          goal: "拿回收据",
          leverage: "原始单据",
          failureCost: "饭店被封",
        },
        {
          character: "经办人",
          goal: "完成封门",
          leverage: "封条",
          failureCost: "考核受阻",
        },
      ],
      contestedProp: "封条",
      choice: "林秀兰挡住店门",
      immediateResult: "封条未贴上",
      changedStake: "经办人必须核对流水",
      conflictLevel: 2,
      irreversibleActionSceneIndex: 1,
      consequenceSceneIndex: 2,
    };
    script.scenes[0].durationSec = 3;
    expect(validateDramaHookPlan(script)).toEqual([]);
    script.scenes[0].durationSec = 4;
    expect(validateDramaHookPlan(script)).toEqual([
      expect.stringContaining("前三秒冲突必须从首镜开始"),
    ]);
  });
});

it("定位被标成兑现后的升级镜，反馈可用于修订原稿", () => {
  const script = hookScript();
  const plan = script.hookPlan!;
  plan.payoff.sceneIndices = [2];
  plan.escalation = [{ ...plan.escalation[0], sceneIndex: 3 }];
  expect(validateDramaHookPlan(script)).toEqual([
    expect.stringContaining("第 2 镜标为兑现，但第 3 镜的升级"),
  ]);
});
