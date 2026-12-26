import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  defaultWritingSettings,
  hasCurrentFinalReview,
} from "@/lib/screenplay/contracts";
import { QUALITY_RULES } from "@/lib/screenplay/quality-review";
import type {
  WritingArtifactKind,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import {
  saveWritingEditorialGlobal,
  saveWritingEditorialReview,
  saveWritingEditorialStructure,
} from "@/services/screenplay/editorial";
import {
  readWritingWorkspace,
  saveWritingScriptDraft,
} from "@/services/screenplay/store";
import { createApprovedWritingWorkspace } from "../fixtures/screenplay-requirements";

afterAll(async () => prisma.$disconnect());

it("保留原稿并验证独立审读的证据、版本、上下游和全剧覆盖", async () => {
  const owner = randomUUID();
  await prisma.user.create({
    data: { id: owner, email: owner + "@example.test" },
  });
  let w = await createApprovedWritingWorkspace(owner, {
    title: "老店",
    operationId: randomUUID(),
    settings: {
      ...defaultWritingSettings(),
      requirements: "她自己重新开店。",
      specification: {
        medium: "short_drama",
        episodeCount: 2,
        targetEpisodeSeconds: 90,
      },
    },
  });
  const target = (kind: WritingArtifactKind, unitKey = "global") =>
    w.artifacts.find((a) => a.kind === kind && a.unitKey === unitKey)!;
  function reviewInput(
    kind: Exclude<WritingArtifactKind, "idea"> | "final_review",
    unitKey = "global",
    episodes = [1, 2]
  ) {
    const artifact = target(kind === "final_review" ? "plan" : kind, unitKey);
    const { revisionId, contentHash, dependenciesHash } = artifact;
    const evidence =
      kind === "final_review"
        ? episodes.map((episode) => ({
            revisionId: target("script", `e${episode}`).revisionId,
            quote: "最后一把钥匙还给她。",
            episode,
          }))
        : [{ revisionId, quote: artifact.text.trim().split("\n")[0].trim() }];
    return {
      kind,
      unitKey,
      expectedVersion: w.version,
      revisionId,
      contentHash,
      dependenciesHash,
      reviewer: { type: "codex", name: "测试审读" },
      report: {
        protocol: 2,
        summary: "本地固定审读样例",
        issues: [],
        chains: [],
        coveredEpisodes: episodes,
        dimensions: Object.keys(QUALITY_RULES).map((key) => ({
          key,
          status: "PASS",
          score: 8,
          reason: "核对当前稿原句。",
          evidence,
        })),
      },
    };
  }
  async function audit(input: ReturnType<typeof reviewInput>) {
    w = await saveWritingEditorialReview(owner, w.id, input);
  }
  w = await saveWritingEditorialGlobal(owner, w.id, {
    kind: "skeleton",
    expectedVersion: w.version,
    content: {
      title: "老店",
      logline: "林秀兰重新开店",
      synopsis:
        "第1集 林秀兰拿到钥匙，自己开门营业。\n第2集 她拿回余下的钥匙并还清债款。",
      ending: "她自己开店。",
      characters: [
        {
          id: "lin",
          name: "林秀兰",
          aliases: [],
          description: "老店店主",
          goal: "恢复营业",
          flaw: "退让",
          arc: "开始独立",
        },
      ],
      arcs: [],
      facts: [],
      promise: "她自己重开老店。",
    },
  });
  const units = [1, 2].map((order) => ({
    key: `e${order}`,
    order,
    title: `第${order}集`,
    summary: "林秀兰打理老店",
    unitType: "episode",
    parentKey: "p1",
  }));
  const events = units.map(({ key, order }) => ({
    id: `event${order}`,
    unitKey: key,
    actorId: "lin",
    action: "取回钥匙",
    object: "钥匙",
    outcome: "重新开店",
    characterIds: ["lin"],
    props: ["钥匙"],
    evidence: "钥匙",
  }));
  const plan = {
    kind: "plan",
    expectedVersion: w.version,
    content: {
      title: "老店",
      units,
      parts: [{ id: "p1", title: "开门", start: 1, end: 2, goal: "重新营业" }],
      storylines: [
        {
          id: "main",
          kind: "main",
          title: "开店",
          start: "不能开门",
          turns: [],
          ending: "重新开店",
          unitKeys: units.map(({ key }) => key),
          eventIds: events.map(({ id }) => id),
        },
      ],
      relationships: [],
      threads: [],
      events,
      ending: "老店重新开门",
    },
  };
  await expect(saveWritingEditorialGlobal(owner, w.id, plan)).rejects.toThrow(
    "上游稿件"
  );
  await audit(reviewInput("skeleton"));
  w = await saveWritingEditorialGlobal(owner, w.id, {
    ...plan,
    expectedVersion: w.version,
  });
  expect(w.units.map(({ key }) => key)).toEqual(["e1", "e2"]);
  await audit(reviewInput("plan"));
  for (const [index, unit] of units.entries()) {
    const { key: unitKey, order } = unit;
    const text = `  \n${order}-1 内 日 老店\n△林秀兰把钥匙取回来。\n林秀兰：今天开门营业。\n△最后一把钥匙还给她。\n`;
    w = await saveWritingScriptDraft(owner, w.id, {
      unitKey,
      text,
      expectedVersion: w.version,
    });
    const raw = target("script", unitKey);
    const event = { ...events[index], evidence: "林秀兰把钥匙取回来。" };
    const structure = {
      unitKey,
      expectedVersion: w.version,
      expectedPlanRevisionId: target("plan").revisionId,
      expectedScriptRevisionId: raw.revisionId,
      outline: {
        unitKey,
        title: unit.title,
        cause: "不能开店",
        action: "取回钥匙",
        result: "重新开店",
        opening: "她来到老店",
        hook: "她准备重新开店",
        characterIds: ["lin"],
        props: ["钥匙"],
        events: [event],
        eventIds: [event.id],
        facts: [],
      },
      beats: {
        unitKey,
        title: unit.title,
        beats: [
          {
            id: "beat",
            eventIds: [event.id],
            location: "老店",
            action: "取回钥匙",
            characterIds: ["lin"],
            props: ["钥匙"],
            dialogueIntent: "说明她开店",
            change: "她可以开门",
            durationSec: 30,
          },
        ],
        estimatedSeconds: 30,
      },
      script: {
        unitKey,
        title: unit.title,
        characterIds: ["lin"],
        props: ["钥匙"],
        events: [event],
        estimatedSeconds: 30,
      },
    };
    await expect(
      saveWritingEditorialStructure(owner, w.id, {
        ...structure,
        script: {
          ...structure.script,
          events: [{ ...event, evidence: "不存在的动作" }],
        },
      })
    ).rejects.toThrow("缺少可对齐的原句证据");
    expect(
      (await readWritingWorkspace(owner, w.id)).artifacts.some(
        (a) => a.unitKey === unitKey && a.kind === "outline"
      )
    ).toBe(false);
    w = await saveWritingEditorialStructure(owner, w.id, structure);
    expect(target("script", unitKey)).toMatchObject({
      text,
      projectionStatus: "current",
      locked: true,
      review: null,
    });
    expect(
      await prisma.writingRevision.findUnique({ where: { id: raw.revisionId } })
    ).toMatchObject({ text });
    await expect(
      saveWritingEditorialReview(
        owner,
        w.id,
        reviewInput("script", unitKey, [order])
      )
    ).rejects.toThrow("上游稿件");
    const outline = reviewInput("outline", unitKey, [order]);
    const fabricated = {
      ...outline.report,
      dimensions: outline.report.dimensions.map((dimension) => ({
        ...dimension,
        evidence: [{ revisionId: outline.revisionId, quote: "稿中没有这句话" }],
      })),
    };
    await expect(
      saveWritingEditorialReview(owner, w.id, {
        ...outline,
        report: fabricated,
      })
    ).rejects.toThrow("审读引文在绑定版本中无法定位");
    await audit(outline);
    expect(target("outline", unitKey).review).toMatchObject({
      status: "pass",
      editorialReviewer: outline.reviewer,
    });
    await expect(
      saveWritingEditorialReview(owner, w.id, outline)
    ).rejects.toThrow("工作区版本");
    await audit(reviewInput("beats", unitKey, [order]));
    const scriptReview = reviewInput("script", unitKey, [order]);
    w = await saveWritingEditorialReview(owner, w.id, {
      ...scriptReview,
      reviewer: { type: "creation_agent", name: "测试编剧" },
    });
    expect(target("script", unitKey).review).toMatchObject({
      model: "创作 Agent 审读 · 测试编剧",
      editorialReviewer: { type: "creation_agent", name: "测试编剧" },
      status: "pass",
    });
    expect(target("script", unitKey).confirmed).toBe(false);
  }
  const final = reviewInput("final_review");
  const oneEpisode = {
    ...final.report,
    dimensions: final.report.dimensions.map((dimension) => ({
      ...dimension,
      evidence: dimension.evidence.slice(0, 1),
    })),
  };
  await expect(
    saveWritingEditorialReview(owner, w.id, { ...final, report: oneEpisode })
  ).rejects.toThrow("终审缺少第 2 集当前正文引文");
  await audit(final);
  expect(hasCurrentFinalReview(w)).toBe(true);
  expect(w.status).toBe("completed");
  expect(
    ((await readWritingWorkspace(owner, w.id)) as WritingSnapshot).finalReview
  ).toMatchObject({ status: "pass", model: "Codex 审读 · 测试审读" });
  expect(w.budgetUsed).toBe(0);
});
