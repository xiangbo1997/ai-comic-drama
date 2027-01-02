import {
  keptOriginalReview,
  reminderReview,
} from "@/services/screenplay/kept-draft";
import { describe, expect, it } from "vitest";
import {
  SCRIPT_RECHECK_LABEL,
  directorDraftIssues,
  defaultWritingSettings,
  STORY_DOCTOR_DIMENSIONS,
} from "@/lib/screenplay/contracts";
import {
  QualityReviewOutputZ,
  type QualityReviewOutput,
} from "@/lib/screenplay/quality-review";
import type {
  WritingArtifactSnapshot,
  WritingReview,
} from "@/lib/screenplay/types";
import {
  directorScriptMissingDimensions,
  finishScriptSupplement,
  scriptRecheckIncomplete,
  directorStructureEvidence,
  directorCarryReviewId,
  projectQualityReview,
  recordReadthrough,
} from "@/services/screenplay/quality-review";

const quote = "林秀兰夺回钥匙，决定自己选新的住处。";
const evidence = [{ revisionId: "draft-1", quote }];
const target: WritingArtifactSnapshot = {
  id: "artifact-1",
  kind: "idea",
  unitKey: "global",
  revisionId: "draft-1",
  version: 1,
  content: {},
  text: quote,
  contentHash: "content-1",
  dependenciesHash: "dependencies-1",
  locked: false,
  stale: false,
  confirmed: false,
  projectionStatus: "current",
  review: null,
};

function output(
  statuses: Partial<
    Record<
      QualityReviewOutput["dimensions"][number]["key"],
      QualityReviewOutput["dimensions"][number]["status"]
    >
  > = {},
  issues: QualityReviewOutput["issues"] = []
): QualityReviewOutput {
  return QualityReviewOutputZ.parse({
    protocol: 2,
    summary: "人物行动和主线可核对。",
    dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
      key,
      status: statuses[key] ?? "PASS",
      score: 8,
      reason: "按当前材料核对。",
      evidence,
    })),
    issues,
    chains: [],
    coveredEpisodes: [],
  });
}

function project(
  report: QualityReviewOutput,
  kind = target.kind,
  rechecking = false
) {
  return projectQualityReview({
    output: report,
    target: { ...target, kind },
    sources: [{ id: target.revisionId, text: [quote] }],
    expectedEpisodes: [],
    availableEpisodes: [],
    finalReview: false,
    validation: [],
    rechecking,
  });
}

function scriptSupplement(
  adjust?: (report: QualityReviewOutput) => void,
  rechecking = false
) {
  const script = {
    ...target,
    kind: "script" as const,
    unitKey: "e1",
    revisionNumber: 2,
    text: "1-1 内 日 楼道\n△" + quote + "\n林秀兰：钥匙我收着。",
  };
  const raw = output();
  raw.coveredEpisodes = [1];
  for (const d of raw.dimensions) {
    if (["completeness", "causality"].includes(d.key))
      d.evidence[0].quote = "漏引了本稿的原文";
    if (!["rhythm", "production", "facts"].includes(d.key)) continue;
    d.status = "VERIFY_REQUIRED";
    if (d.key === "rhythm") d.evidence = [];
    raw.issues.push({
      dimensionKey: d.key,
      priority: d.key === "facts" ? "P3" : "P1",
      status: "VERIFY_REQUIRED",
      location: "门口",
      episodes: [1],
      evidence: d.evidence,
      message: "核对表演和道具",
      why: "待现场核对",
      impact: "估时待核",
      proposedChange: d.key + " 留到现场核对",
      crossEpisode: false,
      acceptance: "现场确认",
    });
  }
  adjust?.(raw);
  const result = projectQualityReview({
    output: raw,
    target: script,
    sources: [{ id: script.revisionId, text: [script.text], episode: 1 }],
    expectedEpisodes: [1],
    availableEpisodes: [1],
    finalReview: false,
    validation: [],
    rechecking,
  });
  const review: WritingReview = {
    ...result,
    id: "script-review",
    action: "review",
    contentHash: script.contentHash,
    dependenciesHash: script.dependenciesHash,
    readManifest: [
      { id: script.revisionId, hash: script.contentHash, scope: "full" },
    ],
    model: "mock",
    createdAt: "",
  };
  return { ...script, review };
}

it.each(
  [[1], [1, 2], [], undefined].map((repairEpisodes) => ({ repairEpisodes }))
)(
  "跨集缺引文保留审核结论，按实际修订集数判断能否补写 $repairEpisodes",
  ({ repairEpisodes }) => {
    const script = scriptSupplement((r) => {
      r.issues.push({
        dimensionKey: "continuity",
        priority: "P1",
        status: "FIX_REQUIRED",
        location: "门口",
        episodes: [1, 2],
        repairEpisodes,
        evidence: [{ revisionId: "draft-1", episode: 1, quote }],
        message: "下一集的钥匙来源缺一环",
        why: "没有交接",
        impact: "人物行动缺依据",
        proposedChange: "补上递钥匙",
        crossEpisode: true,
        acceptance: "接手的人下一集可开门",
        comparison: { before: quote, after: "林秀兰把备用钥匙交给女儿。" },
      });
    });
    const units = [1, 2].map((order) => ({
      id: "unit" + order,
      key: "e" + order,
      order,
      title: "",
      unitType: "episode" as const,
      parentKey: null,
      summary: "",
    }));
    const draft = {
      units,
      settings: defaultWritingSettings(),
      artifacts: [script],
    };
    const issue = script.review.issues.find((i) => i.crossEpisode);
    expect(issue).toMatchObject({
      status: "INSUFFICIENT_EVIDENCE",
      severity: "suggestion",
      repairEpisodes: repairEpisodes ?? [],
    });
    expect(directorDraftIssues(script, script.review, units)).toHaveLength(
      repairEpisodes?.length === 1 ? 1 : 0
    );
    expect(finishScriptSupplement(script, [1])).toBe(script.review);
    expect(keptOriginalReview(draft, script)).toBeUndefined();
    expect(reminderReview(draft, script)).toBeUndefined();
  }
);

describe("正文补评", () => {
  const clear = {
    previousIssues: "clear",
    protectedSettings: "clear",
    causality: "clear",
    timeline: "clear",
    finance: "advisory",
    relationships: "clear",
  } as const;

  it("复审判断与明细矛盾时合并补评，仍说不清则记为提醒，不拦正文", () => {
    const script = scriptSupplement((r) => {
      r.recheck = { ...clear, previousIssues: "issues" };
      for (const d of r.dimensions)
        d.evidence = d.key === "emotion" ? [] : evidence;
    }, true);
    const { review } = script;
    expect(review.status).toBe("needs_review");
    expect(directorScriptMissingDimensions(script, [1])).toEqual([
      SCRIPT_RECHECK_LABEL,
      "情绪与爽点",
    ]);
    expect(scriptRecheckIncomplete(review)).toBe(false);
    const finished = finishScriptSupplement(script, [1]);
    expect(finished.status).toBe("pass");
    expect(finished.quality?.nextStage).toBe("ready_with_verification");
    expect(finished.issues.slice(0, -1)).toEqual(review.issues);
    expect(finished.issues.at(-1)).toMatchObject({
      status: "VERIFY_REQUIRED",
      severity: "suggestion",
      message: expect.stringContaining("上次提出的问题"),
    });
    expect(finished.summary).toMatch(/情绪与爽点这次没评/);
    // 原报告不改。
    expect(review.status).toBe("needs_review");
    // 旧报告没有 recheck 明细，也照样补评。
    delete review.quality!.recheck;
    expect(directorScriptMissingDimensions(script, [1])[0]).toBe(
      SCRIPT_RECHECK_LABEL
    );
  });

  it.each([undefined, "unknown", "issues"] as const)(
    "十维完整但必保设定复核为 %s 时先补评，再记为提醒",
    (status) => {
      const script = scriptSupplement((r) => {
        for (const d of r.dimensions) d.evidence = evidence;
        if (status) r.recheck = { ...clear, protectedSettings: status };
      }, true);
      expect(directorScriptMissingDimensions(script, [1])).toEqual([
        SCRIPT_RECHECK_LABEL,
      ]);
      const finished = finishScriptSupplement(script, [1]);
      expect(finished.status).toBe("pass");
      expect(finished.issues.map((i) => i.id)).toContain(
        "recheck-protectedSettings"
      );
    }
  );

  it("米缸里的红袋：旁边另有感染力建议、小意见或说不清的缺口，仍会补评，不停住", () => {
    const script = scriptSupplement((r) => {
      r.recheck = { ...clear, protectedSettings: "issues" };
      for (const d of r.dimensions) d.evidence = evidence;
    }, true);
    const { review } = script;
    const issue = review.issues[0];
    for (const extra of [
      // 感染力减弱的建议没有 status。
      {
        ...issue,
        status: undefined,
        severity: "suggestion" as const,
        repair: "automatic" as const,
      },
      { ...issue, dimensionKey: "continuity" },
      {
        ...issue,
        status: "FIX_REQUIRED" as const,
        severity: "warning" as const,
      },
      { ...issue, status: "INSUFFICIENT_EVIDENCE" as const },
    ]) {
      const target = {
        ...script,
        review: { ...review, issues: [...review.issues, extra] },
      };
      expect(directorScriptMissingDimensions(target, [1])[0]).toBe(
        SCRIPT_RECHECK_LABEL
      );
      const finished = finishScriptSupplement(target, [1]);
      expect(finished.status).toBe("pass");
      expect(finished.issues.every((i) => i.severity === "suggestion")).toBe(
        true
      );
    }
  });

  it("能定位的必改问题、作者决定、跨集改动、关键场面断裂和代码查出的缺陷照旧处理", () => {
    const script = scriptSupplement((r) => {
      r.recheck = { ...clear, previousIssues: "issues" };
    }, true);
    const { review } = script;
    const issue = {
      ...review.issues[0],
      status: "FIX_REQUIRED" as const,
      severity: "warning" as const,
    };
    for (const item of [
      { ...issue, repair: "automatic" as const },
      { ...issue, source: "validation" as const },
      { ...issue, crossEpisode: true },
      { ...issue, repair: "author" as const },
    ]) {
      const report = { ...review, issues: [item] };
      const target = { ...script, review: report };
      expect(directorScriptMissingDimensions(target, [1])).toEqual([]);
      expect(finishScriptSupplement(target, [1])).toBe(report);
    }
    for (const item of [
      { ...script, locked: true },
      { ...script, revisionNumber: 4 },
      {
        ...script,
        review: { ...review, readthroughPending: ["sound" as const] },
      },
    ])
      expect(directorScriptMissingDimensions(item, [1])).toEqual([]);
  });

  it("补评整份没有本集原文时不当作审过，只允许明确重试或由作者采用", () => {
    const script = scriptSupplement((r) => {
      for (const d of r.dimensions) d.evidence = [];
      for (const i of r.issues) i.evidence = [];
    }, true);
    expect(scriptRecheckIncomplete(script.review)).toBe(true);
    expect(finishScriptSupplement(script, [1])).toBe(script.review);
  });

  it("旧报告同时补评完整性与因果，P1 读演和制作待核保留，原报告不变", () => {
    const script = scriptSupplement();
    const { review } = script;
    delete review.dimensions.find((d) => d.key === "causality")!.unlocatedPass;
    expect(review.dimensions[0].unlocatedPass).toBe(true);
    expect(directorScriptMissingDimensions(script, [1])).toEqual([
      "故事完整性",
      "剧情因果",
    ]);
    const finished = finishScriptSupplement(script, [1]);
    expect(finished.status).toBe("pass");
    expect(finished.quality?.nextStage).toBe("ready_with_verification");
    expect(finished.issues).toEqual(review.issues);
    expect(finished.summary).toMatch(/故事完整性、剧情因果.*这次没评.*终审/);
    const missing = finished.dimensions.filter(
      (d) => d.status === "INSUFFICIENT_EVIDENCE"
    );
    expect(missing).toHaveLength(2);
    for (const dimension of missing)
      expect(dimension).toMatchObject({
        reason: expect.stringContaining("这次没评"),
        evidence: [],
        score: null,
      });
    expect(review.status).toBe("unknown");
    expect(review.summary).not.toContain("这次没评");
    expect(review.dimensions[0].reason).not.toContain("这次没评");
    expect(
      directorScriptMissingDimensions({ ...script, review: finished }, [1])
    ).toEqual([]);
  });
  it("通过意见缺引文、模型说缺内容或意见无法定位都先补评，能定位的必改问题照旧修订", () => {
    const noQuote = scriptSupplement((r) => {
      r.dimensions[0].evidence = [];
    });
    expect(directorScriptMissingDimensions(noQuote, [1])).toContain(
      "故事完整性"
    );
    const cases: Array<(raw: QualityReviewOutput) => void> = [
      (r) => {
        r.dimensions[0].status = "INSUFFICIENT_EVIDENCE";
      },
      (r) => {
        r.dimensions[3].status = "FIX_REQUIRED";
      },
      (r) => {
        // 同维度既有明确改稿要求，又有单独的制作提醒，后者不能抵消前者。
        r.dimensions.find((d) => d.key === "production")!.status =
          "FIX_REQUIRED";
      },
      (r) => {
        r.dimensions[3].evidence[0].episode = 2;
      },
      (r) => {
        r.issues[0].status = "FIX_REQUIRED";
      },
      (r) => {
        r.issues[1].status = "FIX_REQUIRED";
      },
      (r) => {
        r.issues[1].crossEpisode = true;
      },
      (r) => {
        r.issues[1].episodes = [2];
      },
      (r) => {
        for (const d of r.dimensions) d.evidence = [];
      },
    ];
    const concrete = new Set([5]);
    for (const [index, adjust] of cases.entries()) {
      const script = scriptSupplement(adjust);
      const missing = directorScriptMissingDimensions(script, [1]);
      if (concrete.has(index)) {
        expect(missing).toEqual([]);
        expect(finishScriptSupplement(script, [1])).toBe(script.review);
      } else expect(missing.length).toBeGreaterThan(0);
    }
  });
  it("只认本版独立审读全文，保护、待选、旧依赖、作者决定和复审记录缺失均阻断", () => {
    const script = scriptSupplement();
    const { review } = script;
    expect(directorScriptMissingDimensions(script, [2])).toEqual([]);
    for (const item of [
      { ...script, locked: true },
      { ...script, authorProtected: true },
      { ...script, protectedScenes: [1] },
      {
        ...script,
        candidate: { revisionId: "other", content: {}, text: quote },
      },
      { ...script, dependenciesHash: "new" },
      { ...script, revisionNumber: 3 },
      { ...script, kind: "beats" as const },
      { ...script, review: { ...review, readManifest: [] } },
      {
        ...script,
        review: {
          ...review,
          readManifest: [
            { ...review.readManifest[0], historical: true as const },
          ],
        },
      },
      { ...script, review: { ...review, action: "final_review" as const } },
      {
        ...script,
        review: {
          ...review,
          issues: [{ ...review.issues[0], repair: "author" as const }],
        },
      },
    ]) {
      expect(directorScriptMissingDimensions(item, [1])).toEqual([]);
      expect(finishScriptSupplement(item, [1])).toBe(item.review);
    }
  });
});

describe("short drama review stage applicability", () => {
  it.each(["outline", "beats"] as const)(
    "仅按当前 %s 的可见起因、行动和结果补核完整性",
    (kind) => {
      const unitKey = "episode-1";
      const [cause, action, result] = [
        quote,
        "她把钥匙递给女儿。",
        "女儿打开新家的大门。",
      ];
      const base = { unitKey, title: "新家" };
      const content =
        kind === "outline"
          ? {
              ...base,
              cause,
              action,
              result,
              opening: cause,
              hook: "",
              characterIds: [],
              props: [],
              eventIds: ["door"],
              facts: [],
              events: [
                {
                  unitKey,
                  id: "door",
                  actorId: "daughter",
                  action,
                  object: "大门",
                  outcome: result,
                  characterIds: [],
                  props: [],
                  evidence: result,
                },
              ],
            }
          : {
              ...base,
              estimatedSeconds: 30,
              beats: [cause, action, result].map((change, i) => ({
                id: "b" + i,
                location: "门前",
                action: change,
                change,
                eventIds: [],
                characterIds: [],
                props: [],
                dialogueIntent: "",
                durationSec: 10,
              })),
            };
      const subject = {
        ...target,
        kind,
        unitKey,
        text: [cause, action, result].join("\n"),
        content,
        revisionNumber: 1,
      };
      const model = output();
      model.coveredEpisodes = [1];
      model.dimensions.find(
        (d) => d.key === "completeness"
      )!.evidence[0].quote = "未定位的概括性引文";
      const report = projectQualityReview({
        output: model,
        target: subject,
        sources: [{ id: subject.revisionId, text: [subject.text], episode: 1 }],
        expectedEpisodes: [1],
        availableEpisodes: [1],
        finalReview: false,
        validation: [],
        rechecking: false,
      });
      const review = {
        ...report,
        action: "review" as const,
        id: "report",
        contentHash: subject.contentHash,
        dependenciesHash: subject.dependenciesHash,
        readManifest: [
          {
            id: subject.revisionId,
            hash: subject.contentHash,
            scope: "full" as const,
          },
        ],
        model: "mock",
        createdAt: "",
      };
      const item = { ...subject, review };
      expect(review.status).toBe("unknown");
      expect(directorStructureEvidence(item, [1])).toEqual([
        cause,
        action,
        result,
      ]);
      expect(
        directorStructureEvidence({ ...item, text: cause + action }, [1])
      ).toBeUndefined();
      expect(
        directorStructureEvidence({ ...item, kind: "script" }, [1])
      ).toBeUndefined();
      expect(directorCarryReviewId(item, [1])).toBe(review.id);
      expect(
        directorCarryReviewId({ ...item, text: cause + action }, [1])
      ).toBeUndefined();
      expect(
        directorCarryReviewId({ ...item, kind: "script" }, [1])
      ).toBeUndefined();
      expect(
        directorCarryReviewId({ ...item, locked: true }, [1])
      ).toBeUndefined();
      expect(directorCarryReviewId(item, [1, 2])).toBeUndefined();
      expect(
        directorCarryReviewId(
          { ...item, review: { ...review, readManifest: [] } },
          [1]
        )
      ).toBeUndefined();
      review.dimensions.find((d) => d.key === "completeness")!.unlocatedPass =
        false;
      expect(directorStructureEvidence(item, [1])).toBeUndefined();
      expect(directorCarryReviewId(item, [1])).toBeUndefined();
    }
  );
  it("读演引用过长时截取可定位前缀，不把主审核误判为无效", () => {
    const longQuote = "△" + "婆婆把红袋交给儿媳，".repeat(80);
    const script = {
      ...target,
      kind: "script" as const,
      text: "1-1 内 日 客厅\n" + longQuote,
    };
    const report = {
      ...project(output(), "script"),
      contentHash: script.contentHash,
      dependenciesHash: script.dependenciesHash,
      model: "test",
      createdAt: new Date().toISOString(),
      readManifest: [],
    };
    const result = recordReadthrough(
      report,
      script,
      { channel: "pictures", material: longQuote },
      JSON.stringify({
        conflict: "红袋交接",
        answer: "能看出交接动作。",
        quote: longQuote,
        fix: "",
      })
    );
    expect(result.summary).toContain(longQuote.slice(0, 500));
  });

  it("从混入场头且省略△的读演引用提取本版原始动作句", () => {
    const action = "婆婆死死压住红袋，儿媳扶住她的胳膊。";
    const script = {
      ...target,
      kind: "script" as const,
      text:
        "1-6 内 日 门槛前\n△" +
        action +
        "\n1-7 内 日 门口\n△儿媳扶老太太走到门槛前。",
    };
    const report = {
      ...project(output(), "script"),
      contentHash: script.contentHash,
      dependenciesHash: script.dependenciesHash,
      model: "test",
      createdAt: new Date().toISOString(),
      readManifest: [],
    };
    const result = recordReadthrough(
      report,
      script,
      {
        channel: "pictures",
        material:
          "1-6 内 日 门槛前\n△" +
          action +
          "\n1-7 内 日 门口\n△儿媳扶老太太走到门槛前。",
      },
      JSON.stringify({
        conflict: "红袋争夺",
        answer: "动作能看出双方争夺红袋。",
        quote: "1-6 内 日 门槛前\n" + action + "\n1-7 内 日 门口",
        fix: "",
      })
    );
    expect(result.summary).toContain("“△" + action + "”");
  });

  it("拒绝跨场拼接且没有任何本版连续原句的读演引用", () => {
    const script = {
      ...target,
      kind: "script" as const,
      text: "1-6 内 日 门槛前\n△婆婆压住红袋。\n1-7 内 日 门口\n△儿媳扶老太太。",
    };
    const report = {
      ...project(output(), "script"),
      contentHash: script.contentHash,
      dependenciesHash: script.dependenciesHash,
      model: "test",
      createdAt: new Date().toISOString(),
      readManifest: [],
    };
    expect(() =>
      recordReadthrough(
        report,
        script,
        { channel: "pictures", material: "△婆婆压住红袋。\n△儿媳扶老太太。" },
        JSON.stringify({
          conflict: "红袋争夺",
          answer: "两个场景被拼成一条证据。",
          quote: "婆婆压住红袋，儿媳扶老太太。",
          fix: "",
        })
      )
    ).toThrow(/原句/u);
  });

  it("两遍检查分别核对本版原句，未解决的画面问题不能被声音通过覆盖", () => {
    const script = {
      ...target,
      kind: "script" as const,
      text: "1-1 内 日 客厅\n△" + quote + "\n儿子：钥匙怎么在你手里？",
    };
    const report = {
      ...project(output(), "script"),
      contentHash: script.contentHash,
      dependenciesHash: script.dependenciesHash,
      model: "test",
      createdAt: new Date().toISOString(),
      readManifest: [],
    };
    const picture = { channel: "pictures" as const, material: "△" + quote };
    const sound = {
      channel: "sound" as const,
      material: "儿子：钥匙怎么在你手里？",
    };
    const visual = JSON.stringify({
      conflict: "母子争夺钥匙",
      answer: "看不清钥匙原先在谁手里。",
      quote,
      fix: "补一个儿子扣住钥匙的动作。",
    });
    expect(() => recordReadthrough(report, script, sound, visual)).toThrow();
    expect(() =>
      recordReadthrough(
        report,
        { ...script, contentHash: "new" },
        picture,
        visual
      )
    ).toThrow();
    const first = recordReadthrough(report, script, picture, visual);
    // A-145 有的模型会在 JSON 外包一层代码围栏。
    expect(
      recordReadthrough(report, script, picture, "```json\n" + visual + "\n```")
    ).toEqual(first);
    const second = recordReadthrough(
      first,
      script,
      sound,
      JSON.stringify({
        conflict: "争钥匙",
        answer: "儿子质问母亲为何拿到钥匙。",
        quote: "钥匙怎么在你手里",
        fix: "",
      })
    );
    expect(second.summary).toMatch(/只看画面[\s\S]+只听声音/u);
    expect(second.status).toBe("needs_review");
    expect(second.issues).toMatchObject([
      {
        status: "FIX_REQUIRED",
        repair: "automatic",
        citations: [{ revisionId: script.revisionId, quote }],
      },
    ]);
    expect(second.dimensions).toEqual(report.dimensions);
  });
  it("骨架没有时长和时间线依据时，两项不评分，仍核对原问题和必保设定", () => {
    const report: QualityReviewOutput = {
      ...output({
        rhythm: "NOT_APPLICABLE",
        continuity: "INSUFFICIENT_EVIDENCE",
      }),
      recheck: {
        timeline: "unknown",
        relationships: "clear",
        finance: "clear",
        causality: "clear",
        previousIssues: "clear",
        protectedSettings: "clear",
      },
    };
    for (const rechecking of [false, true]) {
      const projected = project(report, "skeleton", rechecking);
      expect(projected.status).toBe("pass");
      expect(
        projected.dimensions
          .filter(({ status }) => status === "NOT_APPLICABLE")
          .map(({ key, score }) => [key, score])
      ).toEqual([
        ["rhythm", null],
        ["continuity", null],
      ]);
    }
    report.recheck!.previousIssues = "issues";
    expect(project(report, "skeleton", true).status).toBe("needs_review");
    report.recheck!.previousIssues = "clear";
    report.recheck!.protectedSettings = "unknown";
    expect(project(report, "skeleton", true).status).toBe("unknown");
  });

  it("骨架中读演和制作提醒留到后面，已经有依据的时间线矛盾仍须修复", () => {
    const note = {
      dimensionKey: "production" as const,
      priority: "P2" as const,
      status: "FIX_REQUIRED" as const,
      location: "拿钥匙",
      episodes: [],
      evidence,
      message: "带道具读演计时",
      why: "需要读演",
      impact: "估时待核对",
      proposedChange: "分镜时核对",
      crossEpisode: false,
      acceptance: "核对时长",
      followUp: "readthrough" as const,
    };
    const review = project(
      output({}, [
        { ...note, message: "核对演员安全", followUp: "production" },
        note,
      ]),
      "skeleton"
    );
    expect(review.status).toBe("pass");
    expect(review.issues).toHaveLength(1);
    expect(review.issues[0]).toMatchObject({
      status: "VERIFY_REQUIRED",
      followUp: "readthrough",
    });
    const conflict = project(
      output({ continuity: "NOT_APPLICABLE" }, [
        {
          ...note,
          followUp: undefined,
          priority: "P1",
          dimensionKey: "continuity",
          message: "钥匙已交还给他人却再次出现",
        },
      ]),
      "skeleton"
    );
    expect(conflict.status).toBe("needs_review");
    expect(
      conflict.dimensions.find((d) => d.key === "continuity")?.status
    ).toBe("FIX_REQUIRED");
  });

  it.each([
    ["warning", "readthrough", "pass", "VERIFY_REQUIRED"],
    ["warning", undefined, "needs_review", "FIX_REQUIRED"],
    ["critical", "readthrough", "needs_review", "FIX_REQUIRED"],
  ] as const)(
    "分集估时 %s，跟进 %s 仅对非阻塞核验保留通过",
    (severity, followUp, status, expected) => {
      const result = projectQualityReview({
        output: output(),
        target: { ...target, kind: "script" },
        sources: [{ id: target.revisionId, text: [quote] }],
        expectedEpisodes: [],
        availableEpisodes: [],
        finalReview: false,
        validation: [
          {
            source: "validation",
            location: "时长",
            severity,
            followUp,
            message: "估时超过单集建议时长",
            proposedChange: "核对实际用时",
            evidence: "",
          },
        ],
        rechecking: false,
      });
      expect(result.status).toBe(status);
      expect(result.issues[0].status).toBe(expected);
      expect(result.dimensions.find((d) => d.key === "rhythm")?.status).toBe(
        expected
      );
      if (status === "pass") {
        expect(result.quality.nextStage).toBe("ready_with_verification");
        expect(result.quality.repairOrder).toEqual([]);
        expect(result.issues[0].followUp).toBe("readthrough");
      }
    }
  );
  it("读演提醒不能补足节奏维度缺少的引文", () => {
    const report = output();
    report.dimensions.find((d) => d.key === "rhythm")!.evidence = [];
    const result = projectQualityReview({
      output: report,
      target: { ...target, kind: "script" },
      sources: [{ id: target.revisionId, text: [quote] }],
      expectedEpisodes: [],
      availableEpisodes: [],
      finalReview: false,
      validation: [
        {
          source: "validation",
          location: "时长",
          severity: "warning",
          followUp: "readthrough",
          message: "超出建议时长",
          proposedChange: "读演计时",
          evidence: "",
        },
      ],
      rechecking: false,
    });
    expect(result.status).toBe("unknown");
  });
  it("缺少故事需求字段可按结构定位，未定结局无需自动修复", () => {
    const issue = {
      dimensionKey: "completeness" as const,
      priority: "P1" as const,
      status: "FIX_REQUIRED" as const,
      location: "故事需求",
      episodes: [],
      evidence: [],
      message: "需要补充",
      why: "当前没有填写此字段",
      impact: "故事发力点不够明确",
      proposedChange: "补充主角的目标",
      crossEpisode: false,
      acceptance: "目标可由角色行动表达",
    };
    const result = project(
      output({}, [
        { ...issue, requirementField: "protagonistGoal" },
        { ...issue, requirementField: "endingDirection", location: "结局" },
      ])
    );
    expect(result.issues[0]).toMatchObject({
      requirementField: "protagonistGoal",
      status: "FIX_REQUIRED",
      repair: "automatic",
      evidence: "",
    });
    expect(result.issues).toHaveLength(1);
  });
  it("excludes episode timing, production, continuity and absent finance from idea review scores", () => {
    const review = project(
      output({ finance: "NOT_APPLICABLE", rhythm: "INSUFFICIENT_EVIDENCE" }, [
        {
          dimensionKey: "production",
          priority: "P1",
          status: "FIX_REQUIRED",
          location: "镜头",
          episodes: [],
          evidence,
          message: "需要镜头计划",
          why: "尚无镜头计划",
          impact: "无法分镜",
          proposedChange: "补充镜头描述",
          crossEpisode: false,
          acceptance: "确认镜头过渡",
        },
      ])
    );
    expect(review.status).toBe("pass");
    expect(review.issues).toEqual([]);
    expect(
      review.dimensions
        .filter(({ status }) => status === "NOT_APPLICABLE")
        .map(({ key, score }) => [key, score])
    ).toEqual([
      ["finance", null],
      ["rhythm", null],
      ["production", null],
      ["continuity", null],
    ]);
    const scored = review.dimensions.filter(({ score }) => score !== null);
    expect(scored.reduce((total, item) => total + item.weight!, 0)).toBe(10);
  });

  it("requires continuity for series planning and separates missing evidence from defects", () => {
    const review = project(output({ continuity: "NOT_APPLICABLE" }), "plan");
    expect(review.status).toBe("unknown");
    expect(review.quality.nextStage).toBe("evidence_required");
    expect(review.issues).toEqual([]);
    expect(
      review.dimensions.find(({ key }) => key === "continuity")
    ).toMatchObject({
      status: "INSUFFICIENT_EVIDENCE",
      score: null,
      weight: 2,
    });
    expect(
      review.dimensions.find(({ key }) => key === "character")?.weight
    ).toBe(1);
  });

  it("retains matching dimension evidence and leaves unsupported dimensions unknown", () => {
    const report = output();
    const unverified = {
      revisionId: target.revisionId,
      quote: "未出现在稿件中的台词",
    };
    const character = report.dimensions.find(({ key }) => key === "character")!;
    character.evidence.push(unverified);
    const emotion = report.dimensions.find(({ key }) => key === "emotion")!;
    emotion.evidence = [unverified];
    expect(project(report, "plan").dimensions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "character",
          status: "PASS",
          evidence: [quote],
        }),
        expect.objectContaining({
          key: "emotion",
          status: "INSUFFICIENT_EVIDENCE",
          evidence: [],
        }),
      ])
    );
  });

  it("keeps established financial problems if the model also marks finance inapplicable", () => {
    const review = project(
      output({ finance: "NOT_APPLICABLE" }, [
        {
          dimensionKey: "finance",
          priority: "P1",
          status: "FIX_REQUIRED",
          location: "选新住处",
          episodes: [],
          evidence,
          message: "主角没有说明可使用的押金来源",
          why: "新住处依赖预付押金",
          impact: "搬迁无法成立",
          proposedChange: "交代已备押金",
          crossEpisode: false,
          acceptance: "可追溯押金来源",
        },
      ])
    );
    expect(review.status).toBe("needs_review");
    expect(
      review.dimensions.find(({ key }) => key === "finance")
    ).toMatchObject({
      status: "FIX_REQUIRED",
      score: null,
    });
  });

  it("carries applicable factual verification as unscored and supports a pass with follow-up", () => {
    const review = project(output({ facts: "VERIFY_REQUIRED" }), "skeleton");
    expect(review.status).toBe("pass");
    expect(review.quality.nextStage).toBe("ready_with_verification");
    expect(review.dimensions.find(({ key }) => key === "facts")).toMatchObject({
      status: "VERIFY_REQUIRED",
      score: null,
    });
  });

  it("allows an idea with optional refinements and keeps core evidence mandatory", () => {
    const report = output({ character: "INSUFFICIENT_EVIDENCE" }, [
      {
        dimensionKey: "emotion",
        priority: "P2",
        status: "FIX_REQUIRED",
        location: "卖点",
        requirementField: "sellingPoints",
        episodes: [],
        evidence,
        message: "可以提炼卖点",
        why: "当前表述侧重人物行动",
        impact: "观众预期还可更明确",
        proposedChange: "突出自主选择带来的情绪回报",
        crossEpisode: false,
        acceptance: "保留主角夺回钥匙的核心创意",
      },
    ]);
    expect(project(report)).toMatchObject({
      status: "pass",
      quality: { nextStage: "ready_with_suggestions", counts: { P2: 1 } },
    });
    expect(
      project(output({ completeness: "INSUFFICIENT_EVIDENCE" })).status
    ).toBe("unknown");
  });

  it("故事需求复审按本版有依据的问题决定是否阻塞", () => {
    const report: QualityReviewOutput = {
      ...output(),
      recheck: {
        timeline: "issues",
        relationships: "unknown",
        finance: "unknown",
        causality: "issues",
        previousIssues: "issues",
        protectedSettings: "clear",
      },
    };
    expect(project(report, "idea", true).status).toBe("pass");
    expect(project(report, "skeleton", true).status).toBe("needs_review");
    report.issues.push({
      dimensionKey: "causality",
      priority: "P1",
      status: "FIX_REQUIRED",
      location: "主角动机",
      requirementField: "protagonistGoal",
      episodes: [],
      evidence: [],
      message: "缺少足以启动骨架的核心目标",
      why: "没有明确主角要完成的事",
      impact: "无法确定骨架的主线",
      proposedChange: "明确主角目标",
      crossEpisode: false,
      acceptance: "已确定可由行动表现的目标",
    });
    expect(project(report, "idea", true).status).toBe("needs_review");
  });

  it("excludes inapplicable rechecks while retaining uncertainty about protected facts", () => {
    const report: QualityReviewOutput = {
      ...output({ finance: "NOT_APPLICABLE" }),
      recheck: {
        timeline: "unknown",
        relationships: "clear",
        finance: "unknown",
        causality: "clear",
        previousIssues: "clear",
        protectedSettings: "clear",
      },
    };
    expect(project(report, "idea", true).status).toBe("pass");
    report.recheck!.protectedSettings = "unknown";
    expect(project(report, "idea", true).status).toBe("unknown");
  });
});

it.each([
  ["两处原句齐全", {}, "pass"],
  ["没有标明正文正确", { scriptIsCorrect: undefined }, "needs_review"],
  ["属于 P0", { priority: "P0" as const }, "needs_review"],
  ["只引规划", { evidence: "plan" }, "needs_review"],
  ["正文引文对不上", { evidence: "wrong" }, "unknown"],
])("A-137 A-138 终审以正文为准：%s", (_, change, expected) => {
  const plan = { ...target, kind: "plan" as const };
  const line = "△她摩挲婚戒，慢慢摘下。";
  const planQuote = { revisionId: plan.revisionId, quote };
  const scriptQuote = { revisionId: "script-1", episode: 1, quote: line };
  const { evidence, ...rest } = change as {
    evidence?: string;
    priority?: "P0";
    scriptIsCorrect?: boolean;
  };
  const raw = output();
  raw.coveredEpisodes = [1];
  raw.issues = [
    {
      dimensionKey: "continuity",
      priority: "P1",
      status: "FIX_REQUIRED",
      location: "规划 ev6",
      episodes: [1],
      evidence:
        evidence === "plan"
          ? [planQuote]
          : evidence === "wrong"
            ? [planQuote, { ...scriptQuote, quote: "正文没有这句" }]
            : [planQuote, scriptQuote],
      message: "规划提前出现空指",
      why: "正文先摩挲再摘戒",
      impact: "规划说法滞后",
      proposedChange: "规划同步正文",
      crossEpisode: false,
      acceptance: "说法一致",
      scriptIsCorrect: true,
      ...rest,
    },
  ];
  const result = projectQualityReview({
    output: raw,
    target: plan,
    sources: [
      { id: plan.revisionId, text: [quote] },
      { id: "script-1", episode: 1, text: [line] },
    ],
    scriptIds: ["script-1"],
    expectedEpisodes: [1],
    availableEpisodes: [1],
    finalReview: true,
    validation: [],
    rechecking: false,
  });
  expect(result.status).toBe(expected);
  if (expected !== "pass") return;
  expect(result.quality?.nextStage).toBe("ready_with_verification");
  expect(result.issues[0]).toMatchObject({
    status: "VERIFY_REQUIRED",
    severity: "suggestion",
    message: "规划提前出现空指",
    proposedChange: "规划同步正文",
  });
  expect(result.quality?.repairOrder).toEqual([]);
});

describe("小意见不拦路（A-152、A-153）", () => {
  const second = "她把新钥匙交给邻居保管。";
  const defect = (
    priority: "P0" | "P1" | "P2" | "P3",
    dimensionKey: "emotion" | "causality" = "emotion"
  ): QualityReviewOutput["issues"][number] => ({
    dimensionKey,
    priority,
    status: "FIX_REQUIRED",
    location: "门口",
    episodes: [],
    evidence,
    message: "这一句可以更具体",
    why: "观众需要看清选择",
    impact: "力度稍弱",
    proposedChange: "补一个动作",
    comparison: { before: quote, after: quote + "她把旧锁放进包里。" },
    crossEpisode: false,
    acceptance: "动作可见",
  });
  const run = (
    kind: WritingArtifactSnapshot["kind"],
    issues: QualityReviewOutput["issues"],
    recheck?: Partial<NonNullable<QualityReviewOutput["recheck"]>>
  ) => {
    const report = output(
      Object.fromEntries(
        issues.map((issue) => [issue.dimensionKey, "FIX_REQUIRED"])
      ),
      issues
    );
    if (recheck)
      report.recheck = {
        timeline: "clear",
        relationships: "clear",
        finance: "clear",
        causality: "clear",
        previousIssues: "clear",
        protectedSettings: "clear",
        ...recheck,
      };
    return projectQualityReview({
      output: report,
      target: { ...target, kind, text: quote + "\n" + second },
      sources: [{ id: target.revisionId, text: [quote + "\n" + second] }],
      expectedEpisodes: [],
      availableEpisodes: [],
      finalReview: false,
      validation: [],
      rechecking: !!recheck,
    });
  };

  it.each(["skeleton", "plan", "outline", "beats"] as const)(
    "%s 只剩小意见时有条件通过",
    (kind) => {
      for (const priority of ["P2", "P3"] as const) {
        const result = run(kind, [defect(priority)]);
        expect(result.status).toBe("pass");
        expect(result.quality?.nextStage).toBe("ready_with_suggestions");
        expect(result.issues).toEqual([
          expect.objectContaining({
            status: "FIX_REQUIRED",
            severity: "suggestion",
            priority,
          }),
        ]);
      }
    }
  );
  it("正文首审的局部实质问题先改一轮，复审后不再拦路", () => {
    expect(run("script", [defect("P2")]).status).toBe("needs_review");
    expect(run("script", [defect("P3")]).status).toBe("pass");
    for (const previousIssues of ["clear", "issues"] as const)
      expect(run("script", [defect("P2")], { previousIssues }).status).toBe(
        "pass"
      );
    expect(
      run("script", [defect("P2")], { protectedSettings: "issues" }).status
    ).toBe("needs_review");
    // 只说有问题却没有明细，不能当小意见放过。
    expect(run("script", [], { timeline: "issues" }).status).toBe(
      "needs_review"
    );
  });
  it("有必改问题时小意见一起改，因果断裂仍拦路", () => {
    for (const priority of ["P0", "P1"] as const) {
      const result = run("outline", [
        defect(priority, "causality"),
        {
          ...defect("P2"),
          evidence: [{ revisionId: "draft-1", quote: second }],
          comparison: { before: second, after: second + "邻居点头。" },
        },
      ]);
      expect(result.status).toBe("needs_review");
      expect(result.issues).toHaveLength(2);
      expect(result.issues.every((i) => i.severity !== "suggestion")).toBe(
        true
      );
    }
  });
});
