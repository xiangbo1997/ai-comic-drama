import { expect, test } from "@playwright/test";
import type { CreationConversation } from "../../src/lib/creation-conversation";

function scriptHandoff() {
  const title = "剧本已通过终审，待你定稿";
  const binding = {
    runId: "project",
    workspaceId: "draft",
    version: 25,
    episode: 1,
    revisionId: "script-2",
    reviewId: "review-2",
    finalReviewId: "final-2",
  };
  const adopt = { ...binding, action: "adopt_script" } as const;
  const optimize = {
    ...binding,
    action: "optimize_script",
    reportId: "report-2",
  } as const;
  const handoff = {
    episode: 1,
    total: 1,
    confirmed: false,
    adoptedCount: 0,
    summary: "建议让父亲的动作先于台词。",
    highlights: ["最该读第1场。父亲迟疑后接过旧表。"],
    advice: {
      scene: 1,
      quote: "修好了？",
      problem: "开口太快。",
      fix: "接表后先停半拍。",
    },
    report: "终审记录已核对，未见叙事阻塞。",
    adopt,
    optimize,
  };
  const data: CreationConversation = {
    run: {
      id: "project",
      workflow: "screenplay",
      status: "ready",
      configId: "cfg",
      modelId: "model",
      writingWorkspaceId: "draft",
      writingVersion: 25,
      completedEpisodes: 1,
      error: null,
      brief: {
        title: "旧表",
        episodeCount: 1,
        seconds: 120,
        requirements: "妹妹交还旧表。",
        style: "写实",
        aspectRatio: "9:16",
        audience: "家庭",
      },
    },
    nodes: [],
    projects: [],
    turns: [
      {
        id: "first",
        message: "写完了吗",
        status: "ready",
        receipt: { text: title },
      },
      {
        id: "report",
        message: "",
        role: "director",
        status: "ready",
        receipt: { text: title },
      },
    ],
    currentScript: {
      version: 2,
      text: "1-1 内 日 钟表店\n△妹妹把旧表交还给父亲。\n父亲：修好了？",
      seconds: 120,
      silent: false,
      state: { state: "completed", saved: 1, total: 1, label: title },
    },
    writingNotice: {
      title,
      text: handoff.report,
      stage: "review",
      handoff,
      issues: [
        { label: "读演时核对", message: "实测交接时长" },
        { label: "制作时核对", message: "道具交接手位" },
        { label: "后续核对", message: "确认道具来源" },
      ],
    },
  };
  return { data, title, handoff, adopt, optimize };
}

for (const width of [375, 1440]) {
  test(
    width + "px 终审交稿合并正文，保留输入，定稿后进入制作下一步",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const { data, title, handoff, adopt } = scriptHandoff();
      let posts = 0;
      let release!: () => void;
      const wait = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          if (route.request().method() === "GET")
            return route.fulfill({ json: data });
          posts++;
          const body = route.request().postDataJSON();
          expect(body.writingRequest).toEqual(adopt);
          await wait;
          data.turns.push({
            id: body.requestId,
            status: "ready",
            writingAction: "adopt_script",
            message: body.message,
            receipt: { text: "已按你的选择定稿。" },
          });
          data.run!.writingVersion = 26;
          data.writingNotice = {
            title: "本集剧本已定稿",
            text: "本版已确认。",
            stage: "review",
            handoff: {
              ...handoff,
              confirmed: true,
              adoptedCount: 1,
              summary: "本版已确认。",
              next: "接下来确认主角和画风，再准备分镜。",
              adopt: undefined,
              optimize: undefined,
            },
          };
          return route.fulfill({ json: { ok: true } });
        }
      );
      await page.goto("/creation-conversation.html");
      const log = page.getByRole("log");
      const card = log.getByRole("region", { name: "终审交稿" });
      await expect(log.getByText(title, { exact: true })).toHaveCount(1);
      await expect(log.getByText("导演 · 写作汇报")).toHaveCount(0);
      await expect(
        page.getByRole("region", { name: "剧本进度与选择" })
      ).toHaveCount(0);
      await expect(card.getByText(handoff.report)).not.toBeVisible();
      await expect(card.getByText(/道具交接手位/)).not.toBeVisible();
      const confirm = card.getByRole("button", {
        name: "确认本版定稿",
        exact: true,
      });
      await expect(confirm).toBeInViewport();
      await expect(card).toContainText("不扣费");
      await expect(card).toContainText("预留 5 次");
      await expect(card).toContainText("第 1 场");
      await expect(card).toContainText("“修好了？”");
      await expect(card).toContainText("开口太快");
      await expect(card).toContainText("接表后先停半拍");
      const details = card.getByText("查看终审报告与后续核验");
      await details.click();
      await expect(card.getByText(handoff.report)).toBeVisible();
      await expect(card.getByText(/道具交接手位/)).toBeVisible();
      await expect(card).toContainText("不妨碍定稿");
      await details.click();
      await card.getByText("展开《旧表》全文").click();
      await expect(
        card.getByText(/妹妹把旧表交还给父亲/).first()
      ).toBeVisible();
      await expect(card.getByText(/只看台词和声音/)).toBeVisible();
      await expect(
        card.getByRole("link", { name: "打开剧本正文" })
      ).toHaveAttribute("href", "/screenplays/draft?stage=script");
      const field = page.getByLabel("输入制作指令");
      await card.getByRole("button", { name: "改一处" }).click();
      await expect(field).toHaveValue(/我想改/);
      await field.fill("");
      await card.getByRole("button", { name: "换个方向" }).click();
      await expect(field).toHaveValue(/讨论/);
      await field.fill("暂存的想法");
      expect(posts).toBe(0);
      await confirm.click();
      await expect(
        card.getByRole("button", { name: "正在确认本版定稿…" })
      ).toBeDisabled();
      await expect(
        card.getByRole("button", { name: "按导演建议优化并复审" })
      ).toBeDisabled();
      release();
      await expect(card.getByRole("status")).toHaveText("本集剧本已定稿");
      await expect(field).toHaveValue("暂存的想法");
      await page.reload();
      await expect(card).toContainText("接下来确认主角和画风");
      await expect(field).toHaveValue("暂存的想法");
      await expect(confirm).toHaveCount(0);
      await expect(
        card.getByRole("button", { name: "按导演建议优化并复审" })
      ).toHaveCount(0);
      await field.fill("");
      await page.reload();
      await expect(field).toHaveValue("");
      await card.getByRole("button", { name: "讨论主角与画风" }).click();
      await expect(field).toHaveValue(/主角形象和画风/);
      await field.fill("");
      await card.getByRole("button", { name: "讨论分镜" }).click();
      await expect(field).toHaveValue(/分镜方案/);
      expect(posts).toBe(1);
    }
  );

  test(
    width +
      "px 终审交稿优化仅提交本版意见，刷新恢复等待，旧版和额度受阻不能重放",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const { data, handoff, optimize } = scriptHandoff();
      let posts = 0;
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          if (route.request().method() === "GET")
            return route.fulfill({ json: data });
          const body = route.request().postDataJSON();
          posts++;
          expect(body.writingRequest).toEqual(optimize);
          data.turns.push({
            id: body.requestId,
            message: body.message,
            status: "processing",
            writingAction: "optimize_script",
          });
          return route.fulfill({ json: { ok: true } });
        }
      );
      await page.goto("/creation-conversation.html");
      const card = page.getByRole("region", { name: "终审交稿" });
      const submit = card.getByRole("button", { name: "按导演建议优化并复审" });
      await expect(submit).toBeInViewport();
      await submit.click();
      const busy = card.getByRole("button", { name: "正在优化并复审…" });
      await expect(busy).toBeDisabled();
      await page.reload();
      await expect(busy).toHaveAttribute("aria-busy", "true");
      await expect(
        card.getByRole("button", { name: "确认本版定稿" })
      ).toBeDisabled();
      data.turns.pop();
      data.run!.writingVersion = 26;
      await page.reload();
      await expect(card.getByRole("alert")).toContainText("版本不一致");
      await expect(submit).toHaveCount(0);
      data.run!.writingVersion = 25;
      data.writingNotice!.handoff = {
        ...handoff,
        optimize: undefined,
        optimizeBlocked: "文字预算不足，请先核对用量。",
      };
      await page.reload();
      await expect(card).toContainText("文字预算不足");
      await expect(submit).toHaveCount(0);
      await expect(
        card.getByRole("button", { name: "确认本版定稿" })
      ).toBeEnabled();
      expect(posts).toBe(1);
    }
  );

  test(
    width + "px 终审交稿后从下一步到视觉设定，保留讨论草稿，不自动出图",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const { data, handoff } = scriptHandoff();
      data.writingNotice = {
        title: "本集剧本已定稿",
        text: "已确认。",
        handoff: {
          ...handoff,
          confirmed: true,
          adoptedCount: 1,
          summary: "已确认。",
          next: "下一步核对主角和画风。",
          adopt: undefined,
          optimize: undefined,
        },
      };
      const production = {
        current: "主角和画风",
        activity: "暂无在途任务",
        stages: {
          script: { target: "script", status: "ready", reason: "已定稿" },
          look: { target: "look", status: "missing", reason: "等待视觉设定" },
        },
        episodes: [{ episode: 1, confirmed: true, ready: true, scenes: 1 }],
        stateVersion: "v1",
        inFlight: [],
        affected: [],
        budget: { approved: 0 },
        intents: [],
        memories: [],
        storage: true,
      };
      let posts = 0;
      await page.route("**/api/creation-agent/**", (route) => {
        if (route.request().method() !== "GET") posts++;
        return route.fulfill({ json: { ...data, production } });
      });
      await page.goto("/creation-conversation.html");
      const card = page.getByRole("region", { name: "终审交稿" });
      const field = page.getByLabel("输入制作指令");
      await field.fill("请沿用这版的光线");
      const next = card.getByRole("button", { name: "查看下一步" });
      await expect(next).toBeInViewport();
      await next.click();
      const panel = page.getByRole("region", { name: "导演制作进度" });
      await expect(panel).toBeInViewport();
      if (width === 375) await expect(field).toHaveCount(0);
      const guide = panel.getByRole("button", { name: "查看视觉设定" });
      await guide.click();
      await expect(field).toHaveValue("请沿用这版的光线");
      await field.fill("");
      await next.click();
      await guide.click();
      await expect(field).toHaveValue(/主角形象和画风/);
      expect(posts).toBe(0);
    }
  );
}

for (const width of [375, 1440])
  test(
    width + "px 完稿失败后结束等待，未生成正文时可直接核对新版需求",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const data: CreationConversation = {
        run: {
          id: "project",
          workflow: "screenplay",
          status: "ready",
          configId: "cfg",
          modelId: "model",
          writingWorkspaceId: "draft",
          completedEpisodes: 0,
          error: null,
          brief: {
            title: "旧表",
            episodeCount: 1,
            seconds: 120,
            requirements: "妹妹交还钥匙。",
            style: "写实",
            aspectRatio: "9:16",
            audience: "家庭",
          },
        },
        nodes: [],
        projects: [],
        turns: [
          {
            id: "turn",
            message: "按讨论的方向写完整集",
            status: "processing",
            activity: "正在等待文字模型",
            elapsedSeconds: 12,
          },
        ],
        writingNotice: {
          title: "故事需求第 2 版",
          text: "确认新版，原稿保留。",
          request: {
            action: "confirm_brief",
            runId: "project",
            workspaceId: "draft",
            version: 3,
            revisionId: "idea-2",
          },
        },
      };
      await page.route("**/api/creation-agent/conversation**", (route) =>
        route.fulfill({ json: data })
      );
      await page.goto("/creation-conversation.html");
      const log = page.getByRole("log");
      await expect(log).toContainText("正在等待文字模型 已用时 12 秒");
      await expect(log).toContainText("尚未生成正文");
      await expect(log.getByRole("link", { name: "阅读分集剧本" })).toHaveCount(
        0
      );
      await expect(
        log.getByRole("link", { name: "核对故事需求" })
      ).toHaveAttribute("href", "/screenplays/draft?stage=requirements");
      data.turns[0].status = "failed";
      data.turns[0].receipt = { text: "故事需求已变更，请核对新版。" };
      await page.reload();
      await expect(log).toContainText("故事需求已变更");
      await expect(log).not.toContainText("正在等待文字模型");
      await expect(
        page.getByRole("button", { name: "按这版写到终审" })
      ).toBeEnabled();
      data.writingNotice = {
        title: "骨架与人物待修订",
        text: "沿用上次有效意见。",
        request: {
          action: "resume",
          runId: "project",
          workspaceId: "draft",
          version: 4,
          revisionId: "skeleton-1",
          jobId: "job",
          reviewId: "review",
        },
      };
      await page.reload();
      await expect(
        log.getByRole("link", { name: "查看骨架与人物" })
      ).toHaveAttribute("href", "/screenplays/draft?stage=skeleton");
      const progress = page.getByRole("region", { name: "剧本进度与选择" });
      const go = progress.getByRole("button", { name: "继续", exact: true });
      await expect(progress).toContainText("接下来修订骨架，再自动复审");
      await expect(go).toBeEnabled();
      data.writingNotice.request!.candidateId = "candidate-1";
      data.writingNotice.request!.candidateReviewId = "report-2";
      data.writingNotice.stage = "skeleton";
      await page.reload();
      await expect(progress).toContainText("接下来按复审意见修订骨架");
      await expect(go).toBeEnabled();
      await expect(page.getByRole("button", { name: "重新审核" })).toHaveCount(
        0
      );
      delete data.writingNotice.request;
      data.writingNotice.title = "骨架重写后仍有待解决的问题";
      await page.reload();
      await expect(page.getByText(data.writingNotice.title)).toBeVisible();
      await expect(
        log.getByRole("link", { name: "查看骨架与人物" })
      ).toHaveAttribute("href", "/screenplays/draft?stage=skeleton");
      for (const [stage, label] of [
        ["plan", "查看全剧规划"],
        ["script", "核对分集稿件"],
        ["review", "查看全剧终审"],
      ] as const) {
        data.writingNotice = {
          stage,
          title: "审核报告已核对，需修订",
          text: "恢复报告不占用文字额度。",
          request: {
            action: stage === "review" ? "recover_review" : "resume",
            runId: "project",
            workspaceId: "draft",
            version: 5,
            revisionId: "current",
            jobId: "failed",
          },
        };
        await page.reload();
        const link = log.getByRole("link", { name: label });
        await expect(link).toHaveCount(1);
        await expect(link).toHaveAttribute(
          "href",
          "/screenplays/draft?stage=" + stage
        );
        await expect(
          log.getByRole("link", { name: "核对故事需求" })
        ).toHaveCount(0);
        await expect(go).toBeEnabled();
        await expect(progress).toContainText(
          stage === "review"
            ? "接下来保存已返回的审核报告。不使用文字调用"
            : "接下来恢复审核报告，再继续写作"
        );
        await expect(
          page.getByRole("button", { name: "重新审核" })
        ).toHaveCount(0);
      }
      data.writingNotice = {
        stage: "plan",
        title: "全剧规划需要补写情节",
        text: "接受旧表的原因不清楚。",
        draftRepair: "修订全剧规划",
        request: {
          action: "resume",
          runId: "project",
          workspaceId: "draft",
          version: 6,
          revisionId: "plan-2",
          reviewId: "report",
          jobId: "review-plan",
        },
      };
      await page.reload();
      await expect(go).toBeEnabled();
      await expect(progress).toContainText("接下来修订全剧规划，再自动复审");
      await expect(progress).not.toContainText("修订骨架");
      await expect(
        log.getByRole("link", { name: "查看全剧规划" })
      ).toHaveAttribute("href", "/screenplays/draft?stage=plan");
      data.writingNotice = {
        stage: "plan",
        title: "全剧规划已核对，可继续写分集大纲",
        text: "待核事项将带入后续写作，无需重审。",
        continueStage: "分集大纲",
        issues: [{ label: "后续核对", message: "旧表价值未确认" }],
        request: {
          action: "resume",
          runId: "project",
          workspaceId: "draft",
          version: 7,
          revisionId: "plan-3",
          reviewId: "report-3",
          jobId: "check-plan",
        },
      };
      await page.reload();
      await expect(go).toBeEnabled();
      await expect(progress).toContainText("接下来写分集大纲");
      await expect(progress).not.toContainText(
        /重新审核全剧规划|修订骨架|恢复审核报告/
      );
      data.writingNotice = {
        stage: "script",
        title: "单集剧本待继续",
        continueStage: "正文",
        text: "节拍已保存，待核事项将带入正文。导演建议读演时核对停顿。",
        issues: [
          {
            label: "读演时核对",
            message: "台词停顿时间待确认",
            suggestion: "保留还表后的停顿。",
          },
        ],
        request: {
          action: "resume",
          runId: "project",
          workspaceId: "draft",
          version: 8,
          revisionId: "beats-2",
          reviewId: "report-4",
          jobId: "check-beats",
        },
      };
      await page.reload();
      const panel = page.getByRole("region", { name: "剧本进度与选择" });
      await expect(go).toBeEnabled();
      await expect(panel).toContainText("接下来写正文");
      // A-158、A-159、A-160 先给成果，再说停下原因和下一步。
      data.writingNotice.saved = {
        text: "已写好骨架与人物、全剧规划、分集大纲、节拍",
        link: "查看已写内容",
        href: "/screenplays/draft?stage=script",
      };
      data.writingNotice.stopReason = "节拍，文字调用额度用完";
      await page.reload();
      await expect(
        panel.getByRole("link", { name: "查看已写内容" })
      ).toHaveAttribute("href", "/screenplays/draft?stage=script");
      await expect(panel).toContainText(/^已写好骨架与人物/);
      await expect(panel).toContainText("停下原因：节拍，文字调用额度用完");
      await expect(go).toBeInViewport();
      await expect(go).toHaveAccessibleDescription(/接下来写正文/);
      if (process.env.SHOT_DIR)
        await page.screenshot({
          path: `${process.env.SHOT_DIR}/notice-${width}.png`,
        });
      await panel.getByRole("button", { name: "查看审核详情" }).click();
      await expect(panel).toContainText("保留还表后的停顿");
      for (const mode of ["reuse", "rewrite"] as const) {
        data.writingNotice = {
          stage: "script",
          scriptReceipt: mode,
          title:
            mode === "reuse"
              ? "第 1 集正文已通过格式和来源校验，待保存"
              : "第 1 集正文需要修正",
          text:
            mode === "reuse"
              ? "保存已有正文，不重新生成。审核使用 1 次文字调用。"
              : "事件引文与正文不一致。重写和审核各用 1 次文字调用。",
          request: {
            action: "resume",
            scriptRecovery: mode,
            runId: "project",
            workspaceId: "draft",
            version: 9,
            jobId: "job-script",
            candidateId: "draft-1",
          },
        };
        await page.reload();
        const action = go;
        await expect(panel).toContainText(
          mode === "reuse"
            ? "接下来保存已有正文，再审核"
            : "接下来重写本集正文，再审核"
        );
        await expect(action).toBeInViewport();
        await expect(action).toBeEnabled();
        await expect(log).toContainText(
          mode === "reuse" ? "已收到正文，待保存" : "正文待修正"
        );
        await expect(log).not.toContainText("尚未生成正文");
        await expect(panel).not.toContainText("恢复审核报告");
        data.writingNotice = {
          stage: "script",
          scriptReceipt: mode,
          running: true,
          title: mode === "reuse" ? "正在核验已返回的正文" : "正在重写本集正文",
          text: "通过校验后保存并审核。",
        };
        await page.reload();
        await expect(
          panel.getByRole("button", { name: data.writingNotice.title + "…" })
        ).toBeDisabled();
        await expect(action).toHaveCount(0);
      }
      data.writingNotice = {
        stage: "plan",
        title: "全剧规划审核报告未通过校验",
        text: "报告为空，重新审核会使用 1 次文字调用。",
        retryReview: "全剧规划",
        request: {
          action: "resume",
          runId: "project",
          workspaceId: "draft",
          version: 6,
        },
      };
      await page.reload();
      await expect(go).toBeEnabled();
      await expect(progress).toContainText("接下来重新审核全剧规划");
      await expect(progress).not.toContainText("恢复审核报告");
      data.writingNotice = {
        stage: "plan",
        title: "正在修订全剧规划",
        text: "正在按这版意见修订",
        running: true,
      };
      await page.reload();
      await expect(
        page.getByRole("button", { name: "正在修订全剧规划…" })
      ).toBeDisabled();
      await expect(go).toHaveCount(0);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px 需求确认绑定原稿，等待、刷新、受阻、终审始终按后台状态显示",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const action = {
        action: "confirm_brief" as const,
        runId: "project",
        workspaceId: "draft",
        version: 1,
        revisionId: "idea-1",
      };
      const data: CreationConversation = {
        run: null,
        nodes: [],
        projects: [],
        turns: [
          {
            id: "latest",
            message: "请写完整",
            status: "ready",
            receipt: { text: "需求已保存，尚未动笔。" },
          },
        ],
        writingNotice: {
          title: "《旧表》· 故事需求第 1 版",
          text: "确认后在原工作区自动写到终审。",
          request: action,
        },
      };
      let posts = 0;
      let finish!: () => void;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          const req = route.request();
          if (req.method() === "POST") {
            posts++;
            expect(req.postDataJSON().writingRequest).toEqual(action);
            await waiting;
            data.turns.push({
              id: req.postDataJSON().requestId,
              message: req.postDataJSON().message,
              status: "ready",
              receipt: { text: "正在审核故事需求" },
            });
            data.writingNotice = {
              title: "正在审核故事需求",
              text: "文字调用已用 1/25 次。可以关掉页面。",
              running: true,
            };
            return route.fulfill({ json: { ok: true } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const card = page.getByRole("region", { name: "剧本进度与选择" });
      const approve = card.getByRole("button", { name: "按这版写到终审" });
      await expect(approve).toBeInViewport();
      await approve.click();
      await expect(
        card.getByRole("button", { name: "正在确认需求并启动写作…" })
      ).toBeDisabled();
      finish();
      await expect(
        card.getByRole("button", { name: "正在审核故事需求…" })
      ).toBeDisabled();
      await page.reload();
      await expect(card).toContainText("1/25");
      data.writingNotice = {
        title: "故事需求待核对",
        text: "上次调用结果未知，请先核对原任务。",
      };
      await page.reload();
      await expect(card).toContainText("请先核对原任务");
      await expect(approve).toHaveCount(0);
      data.writingNotice = {
        title: "单集剧本已通过全剧终审",
        text: "请重点读场1-1。",
      };
      await page.reload();
      await expect(card).toContainText("请重点读场1-1");
      expect(posts).toBe(1);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px 正文补评绑定本版报告，保留原稿，提交和刷新不重复扣费",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const action = {
        action: "resume" as const,
        runId: "project",
        workspaceId: "draft",
        version: 21,
        jobId: "review-script",
        reviewId: "review-1",
        revisionId: "script-1",
      };
      const data: CreationConversation = {
        run: {
          id: "project",
          workflow: "screenplay",
          status: "ready",
          configId: "cfg",
          modelId: "model",
          writingWorkspaceId: "draft",
          completedEpisodes: 1,
          error: null,
          brief: {
            title: "旧表",
            episodeCount: 1,
            seconds: 120,
            requirements: "妹妹交还旧表。",
            style: "写实",
            aspectRatio: "9:16",
            audience: "家庭",
          },
        },
        nodes: [],
        projects: [],
        turns: [
          {
            id: "latest",
            message: "继续写",
            status: "ready",
            receipt: { text: "正文已保存，审核需要补评。" },
          },
        ],
        currentScript: {
          version: 1,
          text: "1-1 内 日 钟表店\n△妹妹把旧表交还给父亲。\n父亲：修好了？",
          seconds: 120,
          silent: false,
          state: {
            state: "reviewing",
            saved: 1,
            total: 1,
            label: "正文已保存",
          },
        },
        writingNotice: {
          stage: "script",
          scriptSupplement: true,
          title: "第 1 集正文已保存，审核需要补评",
          text: "故事完整性、剧情因果缺少可定位的原文依据。导演建议保留原稿，重读本集全文。补评使用 1 次文字调用，画面和声音审读各用 1 次。需预留 3 次，按实际调用占用额度，终审另计。",
          issues: [{ label: "读演时核对", message: "保留父亲接表后的停顿。" }],
          request: action,
        },
      };
      let posts = 0;
      let finish!: () => void;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          const req = route.request();
          if (req.method() === "POST") {
            posts++;
            expect(req.postDataJSON().writingRequest).toEqual(action);
            await waiting;
            data.turns.push({
              id: req.postDataJSON().requestId,
              message: req.postDataJSON().message,
              status: "ready",
              receipt: { text: "正在补评正文" },
            });
            data.currentScript!.state.label = "正在补评正文";
            data.writingNotice = {
              stage: "script",
              title: "正在补评正文",
              text: "正在逐项核对本版动作和对白，原稿已保留。",
              scriptSupplement: true,
              running: true,
            };
            return route.fulfill({ json: { ok: true } });
          }
          return route.fulfill({ json: data });
        }
      );
      await page.goto("/creation-conversation.html");
      const panel = page.getByRole("region", { name: "剧本进度与选择" });
      const submit = panel.getByRole("button", {
        name: "继续",
        exact: true,
      });
      const busy = panel.getByRole("button", { name: "正在补评正文…" });
      await expect(submit).toBeInViewport();
      await expect(panel).toContainText("故事完整性、剧情因果");
      await expect(panel).toContainText("补评使用 1 次文字调用");
      await expect(panel).toContainText("需预留 3 次");
      await expect(panel).toContainText("终审另计");
      await expect(panel).not.toContainText("修订骨架");
      await expect(page.getByRole("log")).not.toContainText("尚未生成正文");
      await panel.getByRole("button", { name: "查看审核详情" }).click();
      await expect(panel).toContainText("保留父亲接表后的停顿");
      await submit.click();
      await expect(
        panel.getByRole("button", { name: "正在继续…" })
      ).toBeDisabled();
      finish();
      await expect(busy).toBeDisabled();
      await page.reload();
      await expect(busy).toHaveAttribute("aria-busy", "true");
      await expect(submit).toHaveCount(0);
      await page.getByText("展开《旧表》全文").click();
      await expect(page.getByRole("log")).toContainText("妹妹把旧表交还给父亲");
      data.currentScript!.state.label = "正文已保存";
      data.writingNotice = {
        stage: "script",
        scriptSupplement: true,
        title: "正文审核需要补评",
        text: "剩余文字调用次数不足，请先核对预算。",
      };
      await page.reload();
      await expect(panel).toContainText("次数不足");
      await expect(submit).toHaveCount(0);
      await expect(busy).toHaveCount(0);
      data.writingNotice = {
        stage: "script",
        scriptSupplement: true,
        title: "第 1 集正文补评未完成",
        text: "未收到有效报告。未自动重发，请核对用量后手动重试。",
        request: { ...action, jobId: "supplement-empty", version: 23 },
      };
      await page.reload();
      await expect(panel).toContainText("核对用量后手动重试");
      await expect(submit).toBeEnabled();
      data.writingNotice = {
        stage: "script",
        scriptSupplement: true,
        title: "第 1 集正文已保存，审核需要补评",
        text: "复审没有明确说明前次修订与必保设定是否符合要求，也没有列出本稿待改的具体问题。情绪与爽点缺少可定位的原文依据。导演建议保留原稿，对照前次意见补评本集全文。补评使用 1 次文字调用，画面和声音审读各用 1 次。需预留 3 次，按实际调用占用额度，终审另计。",
        request: { ...action, jobId: "recheck", version: 25 },
      };
      await page.reload();
      await expect(submit).toBeInViewport();
      await expect(panel).toContainText("前次修订与必保设定");
      await expect(panel).toContainText("情绪与爽点缺少可定位的原文依据");
      data.writingNotice = {
        stage: "script",
        scriptSupplement: true,
        title: "正在补评正文",
        text: "正在核对前次修订与必保设定。逐项核对情绪与爽点的本版引文。",
        running: true,
      };
      await page.reload();
      await expect(busy).toBeDisabled();
      await expect(panel).toContainText("正在核对前次修订与必保设定");
      data.writingNotice = {
        stage: "script",
        scriptSupplement: true,
        retryReview: "正文",
        title: "第 1 集正文补评未完成",
        text: "正文补评没有明确核对前次修订与必保设定，也没有列出本稿待改问题。原稿和上次审核已保留，请重试补评。未自动重发，请核对用量后手动重试。",
        request: { ...action, jobId: "recheck-failed", version: 27 },
      };
      await page.reload();
      await expect(panel).toContainText("接下来重试补评正文");
      await expect(submit).toBeInViewport();
      await expect(panel).not.toContainText("修订骨架");
      expect(posts).toBe(1);
    }
  );

for (const width of [375, 1440])
  test(
    width + "px 未定规模的选题先填集数、时长，失败后保留所填规格",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const id = "4adf4df6-c4cb-4402-af79-cbcd1e95321f";
      let attempts = 0;
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          if (route.request().method() === "POST") {
            const body = route.request().postDataJSON();
            expect(body.topicAction).toEqual({
              action: "create",
              turnId: id,
              episodeCount: 3,
              seconds: 180,
            });
            attempts++;
            return route.fulfill({
              status: 409,
              json: { error: "工作区暂不可用，请稍后重试。" },
            });
          }
          return route.fulfill({
            json: {
              nodes: [],
              projects: [],
              run: null,
              turns: [
                {
                  id,
                  status: "ready",
                  message: "沿用这个方向",
                  receipt: {
                    text: "确认规模后再创建草稿。",
                    topic: {
                      platforms: ["wechat_channels"],
                      canCreate: true,
                      selected: 0,
                      report: {
                        keywords: "重逢",
                        platforms: [],
                        directions: [
                          {
                            title: "旧表",
                            premise: "姐妹重逢",
                            opening: "表停了",
                            progression: "再拨一次",
                            rationale: "动机明确",
                            sourceIds: [],
                          },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          });
        }
      );
      await page.goto("/creation-conversation.html?project=new-fixture");
      const card = page.getByRole("region", { name: "选题搜索 Agent" });
      await expect(
        card.getByRole("button", { name: /创建写作草稿/ })
      ).toHaveCount(0);
      const count = card.getByRole("spinbutton", { name: /集数/ });
      const seconds = card.getByRole("spinbutton", { name: /每集秒数/ });
      await count.fill("3");
      await seconds.fill("9");
      await expect(
        card.getByRole("button", { name: /创建写作草稿/ })
      ).toHaveCount(0);
      await seconds.fill("180");
      await card
        .getByRole("button", { name: "按 3 集 · 每集约 180 秒创建写作草稿" })
        .click();
      await expect(
        page.getByText("工作区暂不可用，请稍后重试。").first()
      ).toBeVisible();
      await expect(count).toHaveValue("3");
      await expect(seconds).toHaveValue("180");
      expect(attempts).toBe(1);
    }
  );

for (const width of [375, 1440]) {
  test(
    width + "px 正文停下时写清原因，有主按钮，也能直接采用去拆分镜",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      const { data } = scriptHandoff();
      const bound = {
        runId: "project",
        workspaceId: "draft",
        version: 25,
        revisionId: "script-4",
        reviewId: "review-4",
      };
      // 先点过“拆成分镜”被拦住，进度卡的按钮仍然可用。
      data.turns = [
        {
          id: "board",
          message: "请按当前正文拆成分镜。",
          status: "ready",
          receipt: {
            text: "第 1 集 · 当前正文审核后需修订。",
            clipQuestion: { episode: 1, sourceId: "script-4", suggested: 15 },
            scriptReview: {
              state: "blocked",
              workspaceId: "draft",
              version: 25,
            },
          },
        },
      ];
      data.writingNotice = {
        stage: "script",
        title: "正文待核对",
        text: "停在第 1 集 1-3 堂屋：红袋在谁手里没交代\n怎么改：补一句老太太松手",
        options: [
          {
            label: "自动修好并继续",
            hint: "按这条意见修改，再自动复审，原稿保留。各用 1 次文字调用。",
            request: { ...bound, action: "fix" },
          },
          {
            label: "就用这一版，去拆分镜",
            hint: "不改稿，不用文字调用。审核意见保留为提醒。",
            request: { ...bound, action: "use_script", episode: 1 },
          },
        ],
      };
      const sent: unknown[] = [];
      await page.route(
        "**/api/creation-agent/conversation**",
        async (route) => {
          if (route.request().method() === "POST")
            sent.push(route.request().postDataJSON().writingRequest);
          return route.fulfill({
            json: route.request().method() === "GET" ? data : { ok: true },
          });
        }
      );
      await page.goto("/creation-conversation.html");
      const panel = page.getByRole("region", { name: "剧本进度与选择" });
      const fix = panel.getByRole("button", { name: "自动修好并继续" });
      const use = panel.getByRole("button", { name: "就用这一版，去拆分镜" });
      await expect(panel).toContainText("怎么改：补一句老太太松手");
      await expect(fix).toBeInViewport();
      await expect(use).toBeInViewport();
      await expect(fix).toHaveAccessibleDescription(/原稿保留/);
      if (process.env.SHOT_DIR)
        await page.screenshot({
          path: `${process.env.SHOT_DIR}/options-${width}.png`,
        });
      await use.click();
      await expect
        .poll(() => sent)
        .toEqual([{ ...bound, action: "use_script", episode: 1 }]);
    }
  );
}
