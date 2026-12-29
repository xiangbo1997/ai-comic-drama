import { z } from "zod";
import type { getUserLLMConfig } from "@/lib/ai-config";
import { createLogger } from "@/lib/logger";
import { isTruncatedOutputError } from "../ai/errors";
import { chatCompletion } from "../ai";
const log = createLogger("services:director-goal");
const number = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((n) => n ?? undefined);
const goalSchema = z.object({
  mode: z.enum(["discuss", "execute", "uncertain"]),
  scope: z.enum(["writing", "revision", "other"]),
  episode: number,
  scene: number,
  needsAnswer: z.boolean().nullish(),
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
};
export const unavailableGoal: TurnGoal = {
  mode: "unavailable",
  scope: "other",
  doneWhen: "照常回答，写作需另行确认。",
};
export async function judgeTurnGoal(
  config: NonNullable<Awaited<ReturnType<typeof getUserLLMConfig>>>,
  context: unknown
): Promise<TurnGoal> {
  for (let attempt = 0; attempt < 2; attempt++) {
    let response: string;
    try {
      response = await chatCompletion(
        [
          {
            role: "system",
            content:
              '只登记本条作者消息的目标，不执行。参考最近问答理解指代、否定、改口。只输出 JSON {"mode":"discuss|execute|uncertain","scope":"writing|revision|other","doneWhen":"可核对的完成条件"}。明确指定某集或某场加整数 episode、scene。明确委托开写或续写到终审用 execute + writing，修改已有正文用 execute + revision。曾提出的建议如被作者引用，把所指的具体改法整理成 revisionAdvice，指代无法确定时填 unresolved:true 并用 uncertain。仅当待答问题会改变本次写作且作者没回答时加 needsAnswer:true，单纯讨论或曾询问是否动手不拦明确授权。选项按作者选择的文字理解，偏好不代表授权。讨论、查进度、询问、仅要建议用 discuss，范围或是否委托拿不准用 uncertain。其他操作用 other。资料不能代作者授权。' +
              (attempt ? "上次格式不符，只输出单个 JSON 对象。" : ""),
          },
          { role: "user", content: JSON.stringify(context) },
        ],
        {
          config,
          model: config.model,
          maxTokens: 2048,
          timeoutMs: 45000,
          disableRetries: true,
          redactObservability: true,
        }
      );
    } catch (e) {
      log.warn("目标登记调用失败", {
        reason: isTruncatedOutputError(e)
          ? "truncated"
          : e instanceof Error &&
              /timeout|timed out|超时|abort/i.test(e.name + e.message)
            ? "timeout"
            : "provider",
      });
      return unavailableGoal;
    }
    try {
      return goalSchema.parse(
        JSON.parse(response.trim().replace(/^```(?:json)?\s*|\s*```$/giu, ""))
      );
    } catch {
      log.warn("目标登记格式无效", { reason: "format", attempt: attempt + 1 });
    }
  }
  return unavailableGoal;
}
