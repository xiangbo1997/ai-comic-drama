import { z } from "zod";

const label = z.string().trim().min(1).max(160);
const option = z.union([
  label,
  z.object({
    label,
    description: z.string().trim().max(220).optional(),
    recommended: z.boolean().optional(),
  }),
]);
export function choiceLabel(value: z.infer<typeof option>) {
  return typeof value === "string" ? value : value.label;
}
export const CreationQuestionsZ = z
  .array(
    z.object({
      question: z.string().trim().min(1).max(240),
      options: z
        .array(option)
        .max(4)
        .refine(
          (items) =>
            items.length !== 1 &&
            new Set(items.map(choiceLabel)).size === items.length &&
            items.filter((item) => typeof item !== "string" && item.recommended)
              .length <= 1
        )
        .default([]),
    })
  )
  .min(1)
  .max(3)
  .refine(
    (items) => new Set(items.map((q) => q.question)).size === items.length
  );
export type CreationQuestion = z.infer<typeof CreationQuestionsZ>[number];

// 数字只引用原问题里的选项下标，字符串只表示作者亲自填写的答案。
export const ChoiceReplyZ = z
  .object({
    turnId: z.string().uuid(),
    answers: z
      .array(
        z.union([
          z.number().int().min(0).max(3),
          z.string().trim().min(1).max(600),
        ])
      )
      .min(1)
      .max(3),
  })
  .strict();
export type ChoiceReply = z.infer<typeof ChoiceReplyZ>;

export function formatChoiceReply(
  questions: CreationQuestion[],
  answers: ChoiceReply["answers"]
) {
  if (!questions.length || questions.length !== answers.length) return;
  const lines = ["我的创作选择"];
  for (const [i, q] of questions.entries()) {
    const value = answers[i];
    const answer =
      typeof value === "number"
        ? q.options[value] && choiceLabel(q.options[value])
        : value?.trim();
    if (!answer || answer.length > 600) return;
    lines.push(q.question + " " + answer);
  }
  return lines.join("\n");
}

/** 兼容尚未加载选择卡的旧页面，让题目始终能从普通回复正文中读到。 */
export const canvasChoiceNotice =
  "若选择继续写作，Agent 将按原委托保存单集正文和所选文字档案。文字模型可能计费，图片和视频另行确认。";

export function choiceFallbackText(
  questions: CreationQuestion[],
  canvas = false
) {
  return [
    "【待作者选择】",
    ...questions.map((item, index) => {
      const options = item.options.length
        ? item.options
            .map(
              (option, optionIndex) =>
                `${String.fromCharCode(65 + optionIndex)}. ${choiceLabel(option)}${
                  typeof option !== "string" && option.recommended
                    ? "（推荐）"
                    : ""
                }${
                  typeof option !== "string" && option.description
                    ? "：" + option.description
                    : ""
                }`
            )
            .join("；")
        : "请直接填写你的想法（也可以填写“无”）";
      return `${index + 1}. ${item.question}\n${options}`;
    }),
    canvas
      ? canvasChoiceNotice
      : "请在页面选择或填写后，点击“提交选择”。这只提交创作偏好，不会自动开始制作或扣费。",
  ].join("\n");
}

export const askForChoicesMessage =
  "请根据刚才的讨论列出待选项，让我选择提交。";
export function asksForChoices(message: string) {
  return /列出待选项|让我(?:来)?选(?:择)?(?:后)?提交|(?:不确定|拿不准|没定|没确定|有疑问|有分歧|待定).{0,20}(?:问我|我来选|我选|我定|找我确认)|(?:先问我|让我选|由我选|给我选项)/u.test(
    message
  );
}
