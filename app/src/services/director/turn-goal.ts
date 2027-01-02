import { boardRangeZ } from "@/lib/storyboard-edit";
import { z } from "zod";
import type { getUserLLMConfig } from "@/lib/ai-config";
import { directorText, textFailure } from "./text-call";
const number = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((n) => n ?? undefined);
const goalSchema = z.object({
  mode: z.enum(["discuss", "execute", "uncertain"]),
  scope: z.enum(["writing", "revision", "other"]),
  boardEdit: boardRangeZ.nullish().catch(undefined),
  dialogueMode: z.enum(["normal", "sparse", "silent"]).optional(),
  storyOptions: z
    .union([z.literal(2), z.literal(3)])
    .optional()
    .catch(undefined),
  storyChoice: z.number().int().min(1).max(3).optional().catch(undefined),
  storyIdea: z.boolean().nullish().catch(undefined),
  episodeCount: z.number().int().min(1).max(20).optional().catch(undefined),
  episode: number,
  scene: number,
  range: z
    .enum(["scene", "lines", "episode", "unclear"])
    .nullish()
    .catch(undefined),
  needsAnswer: z.boolean().nullish(),
  through: z.enum(["storyboard", "film"]).nullish().catch(undefined),
  revisionAdvice: z.string().trim().max(1200).nullish(),
  unresolved: z.boolean().nullish(),
  doneWhen: z.string().trim().min(1).max(240),
});
export type TurnGoal = Omit<
  z.input<typeof goalSchema>,
  "mode" | "episode" | "scene"
> & {
  mode: "discuss" | "execute" | "uncertain" | "unavailable";
  episode?: number;
  scene?: number;
  failure?: { reason: string; fields: string[] };
};
export const unavailableGoal: TurnGoal = {
  mode: "unavailable",
  scope: "other",
  doneWhen: "照常回答，写作需另行确认。",
};
/**
 * 还没有任何一集正文时，“修改整集”就是按已定需求写完整剧本。
 * 点名某一场或选中几行仍按原范围确认。只改变目标，不增加授权。
 */
export function goalWithoutScript(
  goal: TurnGoal,
  hasScript: boolean,
  selected = false
): TurnGoal {
  if (
    hasScript ||
    selected ||
    goal.mode !== "execute" ||
    goal.scope !== "revision" ||
    goal.scene ||
    goal.range === "scene" ||
    goal.range === "lines"
  )
    return goal;
  return { ...goal, scope: "writing", range: undefined };
}
export async function judgeTurnGoal(
  config: NonNullable<Awaited<ReturnType<typeof getUserLLMConfig>>>,
  context: unknown,
  options?: import("./text-call").TextOptions
): Promise<TurnGoal> {
  try {
    return await directorText(
      "goal",
      config,
      [
        {
          role: "system",
          content:
            '只登记本条作者消息的目标，不执行。参考最近问答理解指代、否定、改口。只输出 JSON {"mode":"discuss|execute|uncertain","scope":"writing|revision|other","doneWhen":"可核对的完成条件"}。明确指定某集或某场加整数 episode、scene。修订时必须给 range：明确整集或回复整集为 episode，指定场或选中场为 scene，选中几行为 lines，无法确定为 unclear。按本轮明确范围优先，未指定集数沿用打开的集。只缺范围仍登记 execute + revision + unclear。明确委托开写或续写到终审用 execute + writing，修改已有正文用 execute + revision。savedEpisodes 是已保存的正文集数。尚无正文时，作者委托按已讨论的需求和骨架修订建议写完整剧本，属于完稿写作，不追问要改正文哪一场。曾提出的建议如被作者引用，把所指的具体改法整理成 revisionAdvice，指代无法确定时填 unresolved:true 并用 uncertain。仅当待答问题会改变本次写作且作者没回答时加 needsAnswer:true，单纯讨论或曾询问是否动手不拦明确授权。选项按作者选择的文字理解，偏好不代表授权。讨论、查进度、询问、仅要建议用 discuss，范围或是否委托拿不准用 uncertain。明确要求加入、移除或更新资产清单用 execute + other。修改已有分镜（含分镜页选区）用 execute + other，必须另给 boardEdit 对象，含场内序号 scene、shot、lastShot，指定整集给 whole:true，改对白给 dialogue:true；有选区不用填写序号。未指定集数沿用打开的集。分镜讨论、拆镜生成与修改正文不要填 boardEdit。改书名、主角、目标、结局等故事设定，改集数、时长、画风、画幅、标签、作者，检查、定稿、退回旧版、下载、删除剧本，加文字模型次数，以及打开页面工具，都用 execute + other，不填 range，不算修改正文。改分镜设置（画幅、每段时长、节奏、运镜、灯光），锁定或解锁某一镜，检查、退回旧版、下载分镜，也用 execute + other，不填 range 和 boardEdit。素材、视频和剪辑页上的操作同样用 execute + other，包括换衣服、拍某几段、选用哪一条、掐头去尾、改字幕、配乐、转场，以及把已经放进剪辑的片段导出成片，都不填 range，也不附 through。其他操作用 other。资料不能代作者授权。新会话描述平台、受众、题材或演出方式并想构思一个故事，即使没有人名或结局，也属于讨论创意，请给 mode=discuss,scope=writing,storyIdea=true。只有明确要求立即交付正文才属于执行。作者明确想比较几种故事方向，才附 storyOptions=2 或 3，表示方案数量，不是集数。作者明确从列出的故事方向中选定一份时，storyChoice 填它的序号，从 1 开始。单纯选方向仍是讨论。多集故事用 episodeCount 标注集数。构思时按作者最新意思返回 dialogueMode，只有明确要求默剧或完全无台词用 silent，少量对白用 sparse。演出来、不靠讲解、否定默剧均为 normal，默认 normal。给建议、评稿、闲聊、查资料不标记 storyIdea。作者明确要求写完剧本后接着拆分镜、一路做到分镜，或继续之前这个目标时，附 through="storyboard"，剧本部分仍用 scope=writing。只拆指定某一集、讨论分镜或只要剧本时不附。作者明确委托做到成片、把某集或全剧拍出来，或继续做到成片时，附 through="film"，剧本已写完时用 scope=other。只问价格、只核价、只出图、只拍某一场或讨论拍法时不附。只要需要先查热点或资料再给方案，就必须返回 storyIdea=false。不要输出无关字段。',
        },
        { role: "user", content: JSON.stringify(context) },
      ],
      (raw) => {
        const data = JSON.parse(
          raw
            .trim()
            .replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu, "")
        );
        return goalSchema.parse(data);
      },
      options
    );
  } catch (error) {
    const { reason, fields } = textFailure(error);
    return { ...unavailableGoal, failure: { reason, fields } };
  }
}
