import {
  CreationQuestionsZ,
  type CreationQuestion,
} from "@/lib/creation-choices";
import { checkTextSafety } from "@/lib/content-safety";
import { parseLooseJSON } from "@/lib/json-repair";

export const authorChoicePolicy =
  "你是主 Agent。遇到还不能确定、存在冲突或有多种合理方向的创作选择，先问作者，等待回答后再推进依赖这些选择的工作。尤其要区分借鉴参考稿、续写原剧和另创新剧，以及主线、人物关系、集数、单集时长和结局等分歧。参考稿里的设定、系统默认值和你的建议都不能当作作者已经选定。已有明确答案或已授权你决定的事项不要重复问。作者给的单集时长区间是建议，剧情需要可合理浮动。保留上下限，不再追问唯一秒数。只讨论或查询时不追问无关的规格。作者明确要求列出选项时，结合上文列出最值得决定的选择。对话中的“我的创作选择”只确认偏好，不能当作执行、扣费或制作授权。" +
  '使用 questions 数组，普通创作每次只问一个会改变下一步决定的问题。给出2至4个互不重复的选项，每项写短标题和影响说明，结合当前稿标出一个推荐项并说明取舍。已委托的免费且可撤销的细节直接按推荐推进，说明依据。涉及费用、人工锁、覆盖、定妆或未明确的执行范围必须等作者决定。例如 [{"question":"参考稿怎么用？","options":[{"label":"接着写","description":"保留人物与第一集结尾"},{"label":"另写新故事","description":"只借鉴开场的情绪节奏","recommended":true}]}]。只适合作者自由描述的问题用空 options 数组。不虚构价格、进度或完成情况。不要把自填、确认制作、执行命令、支付或链接当选项。可解释推荐理由，不能替作者选择。没有待定事项就省略 questions。';

export const discussionChoicePolicy =
  authorChoicePolicy +
  '当作者需要在已有故事板修订方案中选定另存范围时，单题选项可附 revision，例如 {"label":"首场试编","revision":{"episode":1,"sceneIds":["1-1"],"pilot":true,"deliverable":"storyboard_with_muse_execution"}}，依实际场号填写。只改画面描述用 storyboard，整集才省略 sceneIds。纯讨论选项不附此字段。' +
  "正文用自然中文回答。需要作者选择时，在正文后另起一行，以 <questions> 开头，直接写上述 JSON 数组并以 </questions> 结尾，标签内不加代码围栏。不要把整篇正文包进 JSON。";

const clip = (value: unknown, max: number) => {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
};
/** 会执行操作的选项必须原样合格，只有纯偏好选项可以裁短。 */
const acts = (item: object) =>
  ["revision", "query", "optionId", "sourceId", "resolution"].some(
    (key) => key in item
  );

/** 模型给的问题常有一处超长、多一个选项或只有一个选项，裁到能显示的样子。 */
function tidyQuestions(value: unknown): unknown {
  const wrapped =
    value && typeof value === "object" && !Array.isArray(value)
      ? ((value as { questions?: unknown }).questions ?? [value])
      : value;
  if (!Array.isArray(wrapped)) return value;
  const asked = new Set<string>();
  return wrapped
    .flatMap((raw: unknown) => {
      const item = (raw ?? {}) as { question?: unknown; options?: unknown };
      const question = clip(item.question, 240);
      if (!question || asked.has(question)) return [];
      asked.add(question);
      const given: unknown[] = Array.isArray(item.options) ? item.options : [];
      if (given.some((o) => o && typeof o === "object" && acts(o)))
        return [{ question, options: given }];
      const labels = new Set<string>();
      let recommended = false;
      const options = given.flatMap((raw) => {
        const o = (typeof raw === "string" ? { label: raw } : (raw ?? {})) as {
          label?: unknown;
          description?: unknown;
          recommended?: unknown;
        };
        const label = clip(o.label, 160);
        if (!label || labels.has(label)) return [];
        labels.add(label);
        const description = clip(o.description, 220);
        const first = o.recommended === true && !recommended;
        recommended ||= first;
        return [
          {
            label,
            ...(description && { description }),
            ...(first && { recommended: true }),
          },
        ];
      });
      // 只给了一个选项就不是选择，改成直接提问。重复的选项说明模型没想清楚，不显示。
      if (given.length === 1) return [{ question, options: [] }];
      if (given.length && options.length < 2) return [];
      const pick = options.findIndex((o) => "recommended" in o);
      return [
        {
          question,
          options:
            pick > 3
              ? [...options.slice(0, 3), options[pick]]
              : options.slice(0, 4),
        },
      ];
    })
    .slice(0, 3);
}

export function readAuthorQuestions(value: unknown) {
  const strict = CreationQuestionsZ.safeParse(value);
  const result = strict.success
    ? strict
    : CreationQuestionsZ.safeParse(tidyQuestions(value));
  if (!result.success || !checkTextSafety(JSON.stringify(result.data)).safe)
    return;
  return result.data;
}

export const invalidQuestion =
  "待选项没有整理完整。请告诉我你的偏好，或让我重新列出待选项。";

// 只解析主 Agent 在回答结尾单独输出的结构，正文、台词与来源都不作为选项。
export function splitDiscussionChoices(
  response: string,
  scope: "single" | "all" = "all"
): {
  text: string;
  questions?: CreationQuestion[];
} {
  const trimmed = response.trim();
  const match =
    /(?:^|\n)\s*<questions>\s*([\s\S]*?)\s*(?:<\/questions>\s*)?$/u.exec(
      trimmed
    );
  if (!match) return { text: trimmed };
  const text = trimmed.slice(0, match.index).trim();
  try {
    const value = parseLooseJSON(match[1]);
    if (Array.isArray(value) && !value.length && text) return { text };
    const parsed = readAuthorQuestions(value);
    const questions = scope === "single" ? parsed?.slice(0, 1) : parsed;
    if (questions)
      return { text: text || "请选好下面的创作方向，再提交给我。", questions };
  } catch {
    // 丢弃损坏的机器字段，保留可读正文。
  }
  return { text: [text, invalidQuestion].filter(Boolean).join("\n") };
}
