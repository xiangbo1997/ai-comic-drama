import { expect, test } from "@playwright/test";
import { defaultWritingSettings } from "../../src/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingReview,
  WritingSnapshot,
} from "../../src/lib/screenplay/types";
import type { WritingRepairBatchMutation } from "../../src/components/screenplay/WritingRepairBatch";

const createdAt = "2026-12-12T10:00:00.000Z";

function artifact(
  kind: "script" | "plan",
  unitKey: string,
  text: string
): WritingArtifactSnapshot {
  return {
    id: `artifact-${unitKey}`,
    kind,
    unitKey,
    revisionId: `revision-${unitKey}`,
    version: 1,
    content: {},
    text,
    contentHash: `hash-${unitKey}`,
    dependenciesHash: "dependencies",
    locked: false,
    stale: false,
    confirmed: false,
    projectionStatus: "current",
    review: {
      action: "review",
      status: "pass",
      summary: "当前稿通过",
      issues: [],
      dimensions: [],
      contentHash: `hash-${unitKey}`,
      dependenciesHash: "dependencies",
      readManifest: [],
      model: "test-model",
      createdAt,
    },
  };
}

for (const width of [375, 1280]) {
  test(`跨集终审修复复审齐全后才批量应用（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const plan = artifact("plan", "global", "全剧规划");
    const scripts = [
      artifact("script", "ep-1", "林秀兰留下账本。"),
      artifact("script", "ep-2", "周敏打开收据。"),
    ];
    const reviewId = "final-current";
    const issueId = "issue-cross";
    const finalReview: WritingReview = {
      ...plan.review!,
      id: reviewId,
      action: "final_review",
      status: "needs_review",
      readManifest: scripts.map(({ revisionId, contentHash }) => ({
        id: revisionId,
        hash: contentHash,
        scope: "full",
      })),
      issues: [
        {
          id: issueId,
          status: "FIX_REQUIRED",
          severity: "warning",
          location: "第 1、2 集",
          message: "账本与收据交接缺失",
          evidence: "",
          proposedChange: "补足交接",
          crossEpisode: true,
          episodes: [1, 2],
          citations: scripts.map(({ revisionId, text }, index) => ({
            revisionId,
            episode: index + 1,
            quote: text,
          })),
        },
      ],
    };
    const state: WritingSnapshot = {
      id: "writing-1",
      title: "老店",
      version: 1,
      settings: {
        ...defaultWritingSettings(),
        configId: "llm-1",
        modelId: "model-1",
        specification: {
          medium: "short_drama",
          episodeCount: 2,
          targetEpisodeSeconds: 90,
        },
      },
      status: "needs_review",
      runMode: "step",
      budgetLimit: 20,
      budgetUsed: 6,
      activeJob: null,
      finalReview,
      error: null,
      units: scripts.map(({ unitKey }, index) => ({
        id: unitKey,
        key: unitKey,
        order: index + 1,
        title: index ? "打开收据" : "留下账本",
        unitType: "episode",
        parentKey: null,
        summary: "交接事件",
      })),
      artifacts: [plan, ...scripts],
      references: [],
      jobs: [],
      updatedAt: createdAt,
    };
    const replacements = ["林秀兰把账本交给周敏。", "周敏从账本取出收据。"];
    const mutations: WritingRepairBatchMutation[] = [];
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/repair-batch")) {
        const body: WritingRepairBatchMutation = request.postDataJSON();
        mutations.push(body);
        if (body.action === "prepare") {
          scripts.forEach((script, index) => {
            script.candidate = {
              revisionId: `candidate-${index + 1}`,
              contentHash: `next-hash-${index + 1}`,
              text: body.patches[index].after,
              content: {},
              batchRepair: {
                batchId: "batch-current",
                reviewId,
                issueId,
                baseRevisionId: script.revisionId,
                stale: false,
                review: null,
              },
            };
          });
        } else {
          finalReview.status = "stale";
        }
        state.version++;
      } else if (path.endsWith("/jobs")) {
        const body = request.postDataJSON();
        const script = scripts.find(({ unitKey }) => unitKey === body.unitKey)!;
        const candidate = script.candidate!;
        expect(body).toMatchObject({
          action: "review",
          artifactKind: "script",
          reviewCandidateRevisionId: candidate.revisionId,
        });
        candidate.batchRepair!.review = {
          ...script.review!,
          contentHash: candidate.contentHash!,
        };
        state.version++;
      }
      await route.fulfill({
        json: path.startsWith("/api/screenplays/writing-1")
          ? state
          : path.endsWith("/configs")
            ? { configs: [] }
            : [],
      });
    });

    await page.goto("/screenplay.html?advanced=1&stage=review");
    const panel = page.getByRole("region", { name: "跨集修复" });
    const save = panel.getByRole("button", {
      name: "保存跨集候选",
      exact: true,
    });
    await expect(save).toBeDisabled();
    for (const [index, replacement] of replacements.entries()) {
      await panel.getByLabel("替换内容").nth(index).fill(replacement);
    }
    await save.click();
    await expect
      .poll(() => mutations[0])
      .toEqual({
        action: "prepare",
        reviewId,
        issueId,
        expectedVersion: 1,
        patches: scripts.map(({ revisionId, text }, index) => ({
          revisionId,
          before: text,
          after: replacements[index],
        })),
      });
    await page.reload();
    const apply = panel.getByRole("button", { name: "应用全部跨集候选" });
    await expect(apply).toBeDisabled();
    await panel.getByText("查看候选差异").first().click();
    await expect(
      panel.getByText(`+ ${replacements[0]}`, { exact: false })
    ).toBeVisible();
    await panel
      .getByRole("button", { name: "复审候选", exact: true })
      .first()
      .click();
    await expect(panel.getByText("候选已通过复审")).toHaveCount(1);
    await expect(apply).toBeDisabled();
    await panel.getByRole("button", { name: "复审候选", exact: true }).click();
    await expect(panel.getByText("候选已通过复审")).toHaveCount(2);
    await apply.click();
    await expect
      .poll(() => mutations[1])
      .toEqual({
        action: "apply",
        expectedVersion: 4,
        candidateRevisionIds: ["candidate-1", "candidate-2"],
      });
    await expect(
      panel.getByText("跨集修复已应用，请重新审核全剧。")
    ).toBeVisible();
  });
}
