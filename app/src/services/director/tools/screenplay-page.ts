import { randomUUID } from "node:crypto";
import { blockedDraft, scriptCheck } from "@/lib/screenplay/desk";
import {
  applyStoryCard,
  readStoryCard,
  STORY_CARD_FIELDS,
  STORY_CARD_KEYS,
  wordsForSeconds,
} from "@/lib/screenplay/story-card";
import { upgradeWritingRequirements } from "@/lib/screenplay/story-requirements";
import { WRITING_TAG_OPTIONS } from "@/lib/screenplay/tags";
import type { WritingSettings, WritingSnapshot } from "@/lib/screenplay/types";
import { VISUAL_STYLES } from "@/lib/screenplay/visual-styles";
import { MAX_WRITING_CALLS } from "@/lib/screenplay/presentation";
import {
  readWritingHistory,
  restoreWritingRevision,
} from "@/services/screenplay/history";
import {
  deleteWritingWorkspace,
  editWritingArtifact,
  listWritingAuthors,
  readWritingWorkspace,
  pauseWritingWorkspace,
  resumeWritingWorkspace,
  startWritingFromStory,
  startWritingJob,
  updateWritingWorkspace,
} from "@/services/screenplay/store";
import {
  GENERAL_WRITING_AGENT,
  WRITING_AGENT_PROFILES,
} from "@/lib/screenplay/writing-agents";
import {
  pageAction,
  screenplayActionInputs as inputs,
  type PageAction,
  type PageActionContext,
} from "./page-actions";

const page = (id: string, query = "") =>
  `/screenplays/${encodeURIComponent(id)}${query}`;
const read = ({ userId, workspaceId }: PageActionContext) =>
  readWritingWorkspace(userId, workspaceId);
/**
 * 正在写时先停下当前一步，改好再接着写，作者不用自己喊暂停（文档 A21 第 4 条）。
 * 已经发出的那次调用照常收尾，结果不影响新任务。没改成也会接着写。
 */
async function whilePaused<T>(
  context: PageActionContext,
  change: (draft: WritingSnapshot) => Promise<T>
) {
  let draft = await read(context);
  const interrupted = !!draft.activeJob;
  const { userId } = context;
  if (interrupted)
    draft = await pauseWritingWorkspace(userId, draft.id, draft.version);
  const resume = async () => {
    const now = await read(context);
    if (now.activeJob) return now;
    const idea = now.artifacts.find(({ kind }) => kind === "idea");
    const storyChanged =
      !!idea?.revisionId &&
      !!draft.requirementsBaseline &&
      draft.requirementsBaseline.revisionId !== idea.revisionId;
    return storyChanged && draft.jobs[0]?.auto
      ? startWritingFromStory(userId, now.id, {
          expectedVersion: now.version,
          revisionId: idea.revisionId,
          replacesActive: true,
        })
      : resumeWritingWorkspace(userId, now.id, {
          expectedVersion: now.version,
          director: true,
          interrupted: true,
        });
  };
  let result: T;
  try {
    result = await change(draft);
  } catch (error) {
    if (interrupted) await resume().catch(() => undefined);
    throw error;
  }
  if (!interrupted) return { draft, result, resumed: undefined };
  const next = await resume().catch((error: Error) => error.message);
  return {
    draft,
    result,
    resumed:
      typeof next === "string"
        ? { text: `刚才那一步已经停下，还没有接着写：${next}` }
        : next.activeJob
          ? {
              text: "刚才那一步先停下了，已经按新的接着写，不用等。",
              writingJobId: next.activeJob.id,
            }
          : { text: "刚才那一步先停下了，现在没有要接着写的内容。" },
  };
}
/** 接在“改好了”后面的说明。没有打断写作时按原来的提示。 */
const afterEdit = (
  draft: WritingSnapshot,
  resumed?: { text: string; writingJobId?: string }
) => ({
  hint: resumed?.text ?? rewriteHint(draft),
  job: resumed?.writingJobId ? { writingJobId: resumed.writingJobId } : {},
});
const scriptOf = (draft: WritingSnapshot, order?: number) => {
  if (!order && draft.units.length > 1)
    throw new Error("这部剧本有好几集，请说清是第几集。");
  const unit = order
    ? draft.units.find((item) => item.order === order)
    : draft.units[0];
  const script = draft.artifacts.find(
    (item) => item.kind === "script" && item.unitKey === unit?.key
  );
  if (!unit || !script?.text.trim())
    throw new Error(
      order ? `第 ${order} 集还没有正文。` : "这部剧本还没有正文。"
    );
  return {
    unit,
    script,
    name: draft.units.length > 1 ? `第 ${unit.order} 集` : "剧本",
  };
};
const rewriteHint = (draft: WritingSnapshot) =>
  draft.artifacts.some(
    ({ kind, revisionId }) => kind !== "idea" && !!revisionId
  )
    ? "已经写好的部分没有动。想照新的重写，就说“按新故事写”。"
    : "写剧本时就按这个来。";
const openStory = (id: string) => [
  { label: "看故事卡", href: page(id, "?stage=requirements") },
];

/** 按作者说的名字找标签。同名时先用一级分类以外的那一个。 */
function tagId(label: string) {
  const found = [...WRITING_TAG_OPTIONS]
    .filter(([, option]) => option.label === label)
    .sort((a, b) => Number(!a[1].parentId) - Number(!b[1].parentId))[0];
  if (!found) throw new Error(`没有“${label}”这个标签，可以到“更多”里选。`);
  return found[0];
}

function withTags(
  settings: WritingSettings,
  add: string[] = [],
  remove: string[] = []
): WritingSettings {
  const removed = new Set(
    settings.tags.filter((id) =>
      remove.includes(WRITING_TAG_OPTIONS.get(id)?.label ?? id)
    )
  );
  const added = add.map(tagId);
  const tags = [
    ...new Set([...settings.tags.filter((id) => !removed.has(id)), ...added]),
  ];
  const kept =
    settings.primaryConflictTag && !removed.has(settings.primaryConflictTag)
      ? settings.primaryConflictTag
      : undefined;
  return {
    ...settings,
    tags,
    primaryConflictTag:
      kept ??
      tags.find((id) => WRITING_TAG_OPTIONS.get(id)?.type === "conflict") ??
      settings.primaryConflictTag,
  };
}

const PAGE_TOOLS = {
  references: "上传和查看参考资料",
  authors: "管理我的作者",
  skills: "选择写作规则",
  model: "换文字模型",
  skeletons: "一次出几套故事结构来比较",
};

/** 剧本页的功能清单。页面按钮和这里调用同一个服务，改一处两边都变。 */
export const SCREENPLAY_ACTIONS: Record<keyof typeof inputs, PageAction> = {
  edit_story: pageAction({
    when: "作者要改书名、主角、目标、谁拦着、结局、故事原话，或补充一定要、不要的内容，包括选定一个结局时用。只填要改的，写改好后的完整一句，没提到的不填。",
    needs:
      "title 书名、protagonist 主角是谁、goal 想要什么、obstacle 谁拦着、ending 最后怎样、idea 故事原话、must 一定要或不要的",
    cost: "不花积分",
    input: inputs.edit_story,
    run: async (context, input) => {
      const { title, idea, must, ...card } = input;
      if (!Object.keys(input).length) throw new Error("请说清要改成什么。");
      const { draft, resumed } = await whilePaused(context, async (draft) => {
        const current = upgradeWritingRequirements(draft.settings);
        const settings = applyStoryCard(current, idea ?? current.requirements, {
          ...readStoryCard(current),
          ...card,
        });
        if (must)
          settings.mustKeep = [current.mustKeep.trim(), must]
            .filter(Boolean)
            .join("\n");
        await updateWritingWorkspace(context.userId, draft.id, {
          expectedVersion: draft.version,
          title,
          settings,
        });
      });
      const { hint, job } = afterEdit(draft, resumed);
      const changed = [
        title && `书名：${title}`,
        ...STORY_CARD_KEYS.map(
          (key) => card[key] && `${STORY_CARD_FIELDS[key].label}：${card[key]}`
        ),
        idea && "故事原话已换成你说的这段",
        must && `一定要或不要的：${must}`,
      ].filter(Boolean);
      return {
        text: `故事改好了。\n${changed.join("\n")}\n\n${hint}`,
        ...job,
        suggestions: openStory(draft.id),
      };
    },
  }),
  edit_settings: pageAction({
    when: "作者要改集数、每集多少秒、画风、横竖屏、题材标签、编剧方向或用哪位作者的文风时用。",
    needs: `episodeCount 集数、episodeSeconds 每集秒数、style 画风（${VISUAL_STYLES.map(({ label }) => label).join("、")}，也可以是作者自己的说法）、aspectRatio（9:16、16:9 或 1:1）、addTags 和 removeTags 标签名数组、author 作者名、writingAgent 编剧方向（${[GENERAL_WRITING_AGENT, ...WRITING_AGENT_PROFILES.map(({ name }) => name)].join("、")}，照抄名字）`,
    cost: "不花积分",
    input: inputs.edit_settings,
    run: async (context, input) => {
      if (!Object.keys(input).length) throw new Error("请说清要改成什么。");
      const changed: string[] = [];
      const { draft, resumed } = await whilePaused(context, async (draft) => {
        let settings = { ...draft.settings };
        if (input.episodeCount || input.episodeSeconds) {
          const spec = settings.specification;
          if (spec.medium !== "short_drama")
            throw new Error("只有短剧能改集数和每集时长。");
          settings.specification = {
            ...spec,
            ...(input.episodeCount && { episodeCount: input.episodeCount }),
            ...(input.episodeSeconds && {
              targetEpisodeSeconds: input.episodeSeconds,
              secondsRange: undefined,
            }),
          };
          if (input.episodeCount) changed.push(`一共 ${input.episodeCount} 集`);
          if (input.episodeSeconds) {
            settings.wordsPerUnit = wordsForSeconds(input.episodeSeconds);
            changed.push(`每集 ${input.episodeSeconds} 秒`);
          }
        }
        if (input.style) {
          const style = VISUAL_STYLES.find(
            ({ label, value }) => input.style === label || input.style === value
          );
          settings.style = style?.value ?? input.style;
          changed.push(`画风：${style?.label ?? input.style}`);
        }
        if (input.aspectRatio) {
          settings.aspectRatio = input.aspectRatio;
          changed.push(`画面：${input.aspectRatio}`);
        }
        if (input.addTags || input.removeTags) {
          settings = withTags(settings, input.addTags, input.removeTags);
          if (input.addTags)
            changed.push(`加上标签：${input.addTags.join("、")}`);
          if (input.removeTags)
            changed.push(`去掉标签：${input.removeTags.join("、")}`);
        }
        if (input.author) {
          const author = (await listWritingAuthors(context.userId)).find(
            ({ name }) => name === input.author
          );
          if (!author)
            throw new Error(
              `“我的作者”里没有“${input.author}”，可以先到“更多”里新建。`
            );
          settings.authorId = author.id;
          changed.push(`文风：${author.name}`);
        }
        if (input.writingAgent) {
          if (settings.specification.medium !== "short_drama")
            throw new Error("只有短剧能选编剧方向。");
          const agent = WRITING_AGENT_PROFILES.find(
            ({ name }) => name === input.writingAgent
          );
          if (!agent && input.writingAgent !== GENERAL_WRITING_AGENT)
            throw new Error(
              `没有“${input.writingAgent}”这个编剧。可以选${[GENERAL_WRITING_AGENT, ...WRITING_AGENT_PROFILES.map(({ name }) => name)].join("、")}。`
            );
          settings.writingAgentId = agent?.id;
          changed.push(`编剧：${agent?.name ?? GENERAL_WRITING_AGENT}`);
        }
        await updateWritingWorkspace(context.userId, draft.id, {
          expectedVersion: draft.version,
          settings,
        });
      });
      const { hint, job } = afterEdit(draft, resumed);
      return {
        text: `改好了。\n${changed.join("\n")}\n\n${hint}`,
        ...job,
        suggestions: openStory(draft.id),
      };
    },
  }),
  write_from_story: pageAction({
    when: "只在作者改过故事或设置，明确说“按新故事写”“照新的重写”时用。一般的开写和续写仍用写作工具。",
    needs: "空对象",
    cost: "用作者自己的文字模型",
    input: inputs.write_from_story,
    run: async (context) => {
      let draft = await read(context);
      const idea = draft.artifacts.find(({ kind }) => kind === "idea");
      if (!idea?.revisionId) throw new Error("还没有故事，请先说说想写什么。");
      const interrupted = !!draft.activeJob;
      if (interrupted)
        draft = await pauseWritingWorkspace(
          context.userId,
          draft.id,
          draft.version
        );
      const next = await startWritingFromStory(context.userId, draft.id, {
        expectedVersion: draft.version,
        revisionId: idea.revisionId,
        replacesActive: interrupted,
      });
      return {
        text: "开始按新故事写了。旧稿都留在历史里，可以关掉页面，写好会自动保存。",
        ...(next.activeJob && { writingJobId: next.activeJob.id }),
        suggestions: [{ label: "看进度", href: page(draft.id) }],
      };
    },
  }),
  check_script: pageAction({
    when: "作者要检查、审一遍某集正文时用。",
    needs: "episode 第几集，只有一集时不填",
    cost: "用一次文字模型",
    input: inputs.check_script,
    run: async (context, input) => {
      const draft = await read(context);
      if (draft.activeJob)
        return {
          text: "导演正在写这部剧本，每写完一份都会自动检查，不用另外查。",
          suggestions: [{ label: "看进度", href: page(draft.id) }],
        };
      const { unit, script, name } = scriptOf(draft, input.episode);
      const next = await startWritingJob(context.userId, draft.id, {
        action: script.projectionStatus === "current" ? "review" : "parse",
        artifactKind: "script",
        unitKey: unit.key,
        expectedVersion: draft.version,
        idempotencyKey: randomUUID(),
        auto: false,
      });
      return {
        text: `正在检查${name}，查完会说最弱的地方和怎么改。`,
        ...(next.activeJob && { writingJobId: next.activeJob.id }),
        suggestions: [
          { label: "看检查结果", href: page(draft.id, "?stage=review") },
        ],
      };
    },
  }),
  confirm_script: pageAction({
    when: "作者明确说剧本或某集可以定稿、就用这版时用。",
    needs: "episode 第几集，只有一集时不填",
    cost: "不花积分",
    input: inputs.confirm_script,
    run: async (context, input) => {
      const draft = await read(context);
      const { script, name } = scriptOf(draft, input.episode);
      const suggestions = [
        { label: "去定稿页", href: page(draft.id, "?stage=review") },
      ];
      if (script.confirmed) return { text: `${name}已经定稿了。`, suggestions };
      const check = scriptCheck(script);
      if (!check.pass)
        return {
          text: check.review
            ? `${name}还有地方要改，改好再定稿。${blockedDraft(draft)?.issue?.message ?? ""}`
            : `${name}还没检查。说“检查剧本”，没问题再定稿。`,
          suggestions,
        };
      const { resumed } = await whilePaused(context, (current) =>
        editWritingArtifact(context.userId, draft.id, {
          artifactId: script.id,
          expectedVersion: current.version,
          confirmed: true,
        })
      );
      return {
        text: [`${name}已定稿。接下来可以拆分镜。`, resumed?.text]
          .filter(Boolean)
          .join("\n"),
        ...(resumed?.writingJobId && { writingJobId: resumed.writingJobId }),
        suggestions: [
          {
            label: "拆分镜",
            message: `给第 ${input.episode ?? 1} 集拆分镜`,
          },
          ...suggestions,
        ],
      };
    },
  }),
  restore_script: pageAction({
    when: "作者要把某集正文退回上一版或指定的旧版时用。",
    needs:
      "episode 第几集，只有一集时不填；version 版本号，没说就不填，退回上一版",
    cost: "不花积分",
    input: inputs.restore_script,
    run: async (context, input) => {
      const draft = await read(context);
      const { script, name } = scriptOf(draft, input.episode);
      const { revisions } = await readWritingHistory(context.userId, draft.id, {
        artifactId: script.id,
        limit: 20,
      });
      const current = revisions.find(({ isCurrent }) => isCurrent);
      const target = revisions.find(
        (item) =>
          !item.candidate &&
          !item.isCurrent &&
          (input.version
            ? item.version === input.version
            : !!current &&
              item.version < current.version &&
              item.text !== current.text)
      );
      if (!target)
        throw new Error(
          input.version
            ? `没有找到${name}的第 ${input.version} 版。`
            : `${name}没有更早的版本。`
        );
      const { resumed } = await whilePaused(context, (current) =>
        restoreWritingRevision(context.userId, draft.id, {
          artifactId: script.id,
          revisionId: target.id,
          expectedVersion: current.version,
        })
      );
      return {
        text: [
          `${name}已退回第 ${target.version} 版。刚才那一版还在历史里。`,
          resumed?.text,
        ]
          .filter(Boolean)
          .join("\n"),
        ...(resumed?.writingJobId && { writingJobId: resumed.writingJobId }),
        suggestions: [
          { label: "看正文", href: page(draft.id, "?stage=script") },
        ],
      };
    },
  }),
  download_script: pageAction({
    when: "作者要下载或导出剧本、故事和人物、每集安排时用。",
    needs:
      "episode 第几集，要全部时不填；content 为 script（默认）、skeleton 故事和人物或 plan 每集安排；format 为 docx（默认）、txt 或 json 备份",
    cost: "不花积分",
    readOnly: true,
    input: inputs.download_script,
    run: async (context, input) => {
      const draft = await read(context);
      const content = input.content ?? "script";
      const names = {
        script: "剧本",
        skeleton: "故事和人物",
        plan: "每集安排",
      };
      if (
        !draft.artifacts.some(
          (item) => item.kind === content && item.text.trim()
        )
      )
        throw new Error(`${names[content]}还没写好，暂时没有可以下载的。`);
      const unit =
        content === "script" && input.episode
          ? scriptOf(draft, input.episode).unit
          : undefined;
      const query = new URLSearchParams({
        format: content === "script" ? (input.format ?? "docx") : "txt",
        ...(content !== "script" && { kind: content }),
        ...(unit && { unitKey: unit.key }),
      });
      const label = `${unit && draft.units.length > 1 ? `第 ${unit.order} 集` : ""}${names[content]}`;
      return {
        text: `${label}准备好了，点下面的按钮下载。`,
        suggestions: [
          {
            label: `下载${label}`,
            href: `/api/screenplays/${encodeURIComponent(draft.id)}/export?${query}`,
          },
        ],
      };
    },
  }),
  add_writing_calls: pageAction({
    when: "写作因为文字模型次数用完而停下，作者同意再加次数接着写时用。",
    needs: "空对象",
    cost: "用作者自己的文字模型",
    input: inputs.add_writing_calls,
    run: async (context) => {
      const draft = await read(context);
      if (draft.activeJob)
        return {
          text: "导演还在写，次数够用。快用完时会停下来告诉你，到时再加。",
          suggestions: [{ label: "看进度", href: page(draft.id) }],
        };
      const budgetLimit = Math.min(MAX_WRITING_CALLS, draft.budgetUsed + 50);
      if (budgetLimit <= draft.budgetUsed)
        throw new Error("次数已经加到上限，不能再加了。");
      const next = await resumeWritingWorkspace(context.userId, draft.id, {
        expectedVersion: draft.version,
        budgetLimit: Math.max(budgetLimit, draft.budgetLimit),
      });
      return {
        text: next.activeJob
          ? "加好了，接着往下写。"
          : "次数够用，现在没有要接着写的内容。",
        ...(next.activeJob && { writingJobId: next.activeJob.id }),
        suggestions: [{ label: "看进度", href: page(draft.id) }],
      };
    },
  }),
  open_page_tool: pageAction({
    when: "作者要上传参考资料、管理我的作者、选写作规则、换文字模型或比较几套故事结构时用。这些要在页面上选文件或对比，给作者打开对应位置。",
    needs: "tool，references、authors、skills、model 或 skeletons 之一",
    cost: "不花积分",
    readOnly: true,
    input: inputs.open_page_tool,
    run: async (context, { tool }) => ({
      text: `${PAGE_TOOLS[tool]}要在剧本页上操作，我帮你打开。`,
      suggestions: [
        {
          label: `去${PAGE_TOOLS[tool]}`,
          href: page(
            context.workspaceId,
            `?stage=${tool === "skeletons" ? "skeleton" : "requirements"}&advanced=1`
          ),
        },
      ],
    }),
  }),
  delete_script: pageAction({
    when: "作者要删掉这部剧本时用。第一次只问清楚，作者回复“确认删除”才会删。",
    needs: "空对象",
    cost: "不花积分",
    input: inputs.delete_script,
    run: async (context) => {
      const draft = await read(context);
      const said = context.message.replace(/[\s。.!！，,]/gu, "");
      if (
        said !== "确认删除" &&
        said !== `确认删除《${draft.title.replace(/\s/gu, "")}》`
      )
        return {
          undone: true,
          text: `要删掉《${draft.title}》吗？剧本会从列表里消失，在这里也打不开。已经做好的分镜、图片和视频还在。\n\n确定要删，就回复“确认删除”。`,
          suggestions: [{ label: "先看看剧本", href: page(draft.id) }],
        };
      await deleteWritingWorkspace(context.userId, draft.id);
      return {
        text: `《${draft.title}》已删除。做好的分镜、图片和视频还在。`,
        suggestions: [{ label: "看剧本列表", href: "/screenplays" }],
      };
    },
  }),
};
