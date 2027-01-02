import { prisma } from "@/lib/prisma";
import {
  readWritingWorkspace,
  updateWritingWorkspace,
} from "@/services/screenplay/store";
import {
  modelActionInputs as inputs,
  pageAction,
  type PageAction,
} from "./page-actions";

const KINDS = {
  text: { category: "LLM", label: "文字模型", hash: "llm" },
  image: { category: "IMAGE", label: "出图模型", hash: "image" },
  video: { category: "VIDEO", label: "视频模型", hash: "video" },
} as const;
const plain = (name: string) => name.toLowerCase().replace(/[\s\-_.·]/gu, "");

/** 换模型。和页面上直接换默认模型改的是同一处。 */
export const MODEL_ACTIONS: Record<keyof typeof inputs, PageAction> = {
  choose_model: pageAction({
    when: "作者要换整部都用的文字模型、出图模型或视频模型，或者问现在用的是哪个、有哪些能换时用。只换某一段视频的模型用 clip_settings。",
    needs:
      "kind 为 text 写剧本和拆分镜的文字模型、image 出图或 video 拍视频；model 模型的名字，只是问有哪些就不填",
    cost: "不花积分",
    input: inputs.choose_model,
    run: async ({ userId, workspaceId }, { kind, model }) => {
      const { category, label, hash } = KINDS[kind];
      const configs = (
        await prisma.userAIConfig.findMany({
          where: {
            userId,
            isEnabled: true,
            testStatus: "SUCCESS",
            provider: { category, isActive: true },
          },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: {
            id: true,
            selectedModel: true,
            provider: { select: { name: true } },
          },
        })
      ).map(({ id, selectedModel, provider }) => ({
        id,
        selectedModel,
        name: [provider.name, selectedModel].filter(Boolean).join(" "),
      }));
      const settings = {
        label: "去模型配置",
        href: `/settings/ai-models#${hash}`,
      };
      if (!configs.length)
        return {
          undone: true,
          text: `还没有测试通过的${label}，先去加一个。`,
          suggestions: [settings],
        };
      const others = (list: typeof configs) =>
        list.slice(0, 4).map(({ name }) => ({
          label: name,
          message: `${label}换成 ${name}`,
        }));
      if (!model)
        return {
          text: `现在默认用 ${configs[0].name}。${configs.length > 1 ? "想换哪个，点下面的。" : "要用别的，先在模型配置里加。"}`,
          suggestions: [...others(configs.slice(1)), settings],
        };
      const wanted = plain(model);
      const exact = configs.filter(({ name }) => plain(name) === wanted);
      const fits = exact.length
        ? exact
        : configs.filter(({ name }) => plain(name).includes(wanted));
      if (fits.length !== 1)
        return {
          undone: true,
          text: fits.length
            ? `“${model}”对得上 ${fits.length} 个，没有换。是哪一个？`
            : `测试通过的${label}里没有“${model}”，没有换。`,
          suggestions: [...others(fits.length ? fits : configs), settings],
        };
      const [picked] = fits;
      await prisma.$transaction([
        prisma.userAIConfig.updateMany({
          where: {
            userId,
            provider: { category },
            isDefault: true,
            id: { not: picked.id },
          },
          data: { isDefault: false },
        }),
        prisma.userAIConfig.updateMany({
          where: { id: picked.id, userId },
          data: { isDefault: true },
        }),
      ]);
      // 剧本自己记着用哪个文字模型，只换默认不会跟着变。
      let note = "";
      if (kind === "text" && picked.selectedModel) {
        const draft = await readWritingWorkspace(userId, workspaceId);
        if (draft.activeJob)
          note = "这部剧本正在写，写完这一轮再换，说一声就行。";
        else if (
          draft.settings.configId !== picked.id ||
          draft.settings.modelId !== picked.selectedModel
        ) {
          await updateWritingWorkspace(userId, draft.id, {
            expectedVersion: draft.version,
            settings: {
              ...draft.settings,
              configId: picked.id,
              modelId: picked.selectedModel,
            },
          });
          note = "这部剧本以后也用它写。";
        }
      }
      return {
        text: `${label}换成 ${picked.name} 了，以后都用它。${
          kind === "video"
            ? "单独选过模型的片段不变。"
            : kind === "image"
              ? "已经报过价的要重新报价。"
              : note
        }`,
        suggestions: [settings],
      };
    },
  }),
};
