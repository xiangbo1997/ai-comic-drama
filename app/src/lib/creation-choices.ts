import { z } from "zod";

export const revisionFields = {
  sceneIds: z
    .array(
      z
        .string()
        .trim()
        .regex(/^\d{1,3}-\d{1,3}$/u)
    )
    .min(1)
    .max(100)
    .nullish(),
  deliverable: z
    .enum(["storyboard", "storyboard_with_muse_execution"])
    .nullish(),
  repair: z.enum(["director_continuity"]).nullish(),
  pilot: z.boolean().nullish(),
  sourceVersion: z.number().int().positive().nullish(),
  preserveDirectorLayer: z.literal(true).nullish(),
  mediaExecution: z.literal(false).nullish(),
};
export const RevisionSpecZ = z
  .object({
    ...revisionFields,
    episode: z.number().int().min(1).max(100),
  })
  .strict()
  .refine(
    (v) =>
      (!v.pilot || !!v.sceneIds?.length) &&
      (!v.sceneIds ||
        (new Set(v.sceneIds).size === v.sceneIds.length &&
          v.sceneIds.every((id) => id.startsWith(v.episode + "-"))))
  );
export type RevisionSpec = z.infer<typeof RevisionSpecZ>;
const label = z.string().trim().min(1).max(160);
const option = z.union([
  label,
  z
    .object({
      label,
      revision: RevisionSpecZ.optional(),
      query: z.literal("muse_performance_status").optional(),
      optionId: z.string().uuid().optional(),
      sourceId: z.string().trim().min(1).max(160).optional(),
      resolution: z.enum(["adopt", "discard", "director_review"]).optional(),
      description: z.string().trim().max(220).optional(),
      recommended: z.boolean().optional(),
    })
    .refine(
      (o) =>
        !o.query || !(o.optionId || o.sourceId || o.resolution || o.revision)
    ),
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
// 模型只能提出文字候选范围。选项标识、来源和采用动作由服务器在核实版本后签发。
type Question = z.infer<typeof CreationQuestionsZ>[number];
export type RevisionOption = Exclude<Question["options"][number], string> & {
  optionId?: string;
  sourceId?: string;
  resolution?: "adopt" | "discard" | "director_review";
};
export type CreationQuestion = {
  question: string;
  options: (string | RevisionOption)[];
};

// 数字只引用原问题里的选项下标，字符串只表示作者亲自填写的答案。
export const ChoiceReplyZ = z
  .object({
    turnId: z.string().uuid(),
    asMessage: z.literal(true).optional(),
    optionId: z.string().uuid().optional(),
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

// 已保存的查询选项只读。标签、文本答案和用户输入都不签发制作动作。
export function museStatusChoice(
  questions: CreationQuestion[],
  reply: ChoiceReply
) {
  const index = reply.answers[0];
  if (
    questions.length !== 1 ||
    reply.answers.length !== 1 ||
    typeof index !== "number" ||
    reply.optionId
  )
    return false;
  const item = questions[0].options[index];
  return (
    !!item &&
    typeof item !== "string" &&
    item.query === "muse_performance_status" &&
    !item.optionId &&
    !item.revision &&
    !item.resolution
  );
}
export function revisionOption(
  questions: CreationQuestion[],
  reply: ChoiceReply
) {
  const index = reply.answers[0];
  if (
    questions.length !== 1 ||
    reply.answers.length !== 1 ||
    typeof index !== "number" ||
    !reply.optionId
  )
    return;
  const selected = questions[0].options[index];
  if (
    selected &&
    typeof selected !== "string" &&
    !selected.query &&
    selected.optionId === reply.optionId &&
    (selected.resolution || selected.revision)
  )
    return selected;
}

/**
 * 恢复旧选择卡里的明确分镜试点。
 *
 * 早期选择卡只保存了作者可见的文字选项，没有附带 revision 字段。只要
 * 选项同时写明场号和试点动作，就可以从这张由服务端保存的问题卡恢复范围，
 * 再交给分镜服务重新核对正文与版本。没有场号、包含否定语义或只是泛泛的
 * “试试”不会进入执行分支。
 */
export function revisionSelection(
  questions: CreationQuestion[],
  reply: ChoiceReply
): RevisionOption | undefined {
  const signed = revisionOption(questions, reply);
  if (signed) return signed;
  if (
    questions.length !== 1 ||
    reply.answers.length !== 1 ||
    typeof reply.answers[0] !== "number"
  )
    return;
  const selected = questions[0].options[reply.answers[0]];
  if (
    selected === undefined ||
    (typeof selected !== "string" && selected.query)
  )
    return;

  const label = choiceLabel(selected);
  const description =
    typeof selected === "string" ? "" : (selected.description ?? "");
  // 旧卡只从作者选中的执行选项恢复委托。提问里提到试点，不代表查看进度也要生成。
  if (
    !/^(?:请|先|开始|直接|仅|只|现在|按原计划|同意|确认|就|帮我|让导演|\s)*(?:做|试做|试编|生成|转换|编译|转制|另存|修订|重做|执行|进行)/u.test(
      label
    )
  )
    return;
  const source = [questions[0].question, label, description].join("\n");
  if (
    !/(?:试点|试做|试编|小范围)/u.test(source) ||
    /(?:不|不要|暂不|先不|无需|不想).{0,12}(?:试点|试做|试编|转制|生成)/u.test(
      source
    )
  )
    return;
  const sceneIds = [
    ...source.matchAll(/(?<!\d)(\d{1,3})\s*[-－—]\s*(\d{1,3})(?!\d)/gu),
  ].map((match) => `${Number(match[1])}-${Number(match[2])}`);
  if (!sceneIds.length || new Set(sceneIds).size !== sceneIds.length) return;
  const episode = Number(sceneIds[0].split("-")[0]);
  if (sceneIds.some((id) => Number(id.split("-")[0]) !== episode)) return;
  const deliverable = /Muse|五层|执行稿|提示词|转制/u.test(source)
    ? "storyboard_with_muse_execution"
    : "storyboard";
  const revision = RevisionSpecZ.safeParse({
    episode,
    sceneIds,
    pilot: true,
    deliverable,
  });
  if (!revision.success) return;
  return {
    ...(typeof selected === "string" ? { label: selected } : selected),
    revision: revision.data,
  };
}

/** 给新生成的选择卡补齐可安全核对的分镜范围，旧卡仍可由 revisionSelection 读取。 */
export function enrichRevisionQuestions(
  questions: CreationQuestion[],
  turnId: string
): CreationQuestion[] {
  return questions.map((question) => ({
    ...question,
    options: question.options.map((option, index) => {
      if (typeof option !== "string" && option.revision) return option;
      const inferred = revisionSelection([question], {
        turnId,
        answers: [index],
      });
      if (!inferred?.revision) return option;
      return typeof option === "string"
        ? { label: option, revision: inferred.revision }
        : { ...option, revision: inferred.revision };
    }),
  }));
}

export function choiceNotice(questions: CreationQuestion[]) {
  const actions = questions
    .flatMap((q) => q.options)
    .filter((o) => typeof o !== "string" && o.optionId);
  if (
    actions.some(
      (o) => typeof o !== "string" && o.resolution === "director_review"
    )
  )
    return "委托复核会调用文字模型，可能计费。通过后保存为新版，有冲突时保留原版。不会提交视频或确认视频费用。";
  if (actions.some((o) => typeof o !== "string" && o.resolution))
    return "采用会保存为新版，放弃会保留原版。两项都不会提交视频或扣视频费用。";
  if (actions.length)
    return "选择生成将另存文字候选，文字模型可能计费。不会自动采用或提交视频。";
}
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
      : (choiceNotice(questions) ??
        "请在页面选择或填写后，点击“提交选择”。这只提交创作偏好，不会自动开始制作或扣费。"),
  ].join("\n");
}

export const askForChoicesMessage =
  "请根据刚才的讨论列出待选项，让我选择提交。";
export function asksForChoices(message: string) {
  return /列出待选项|让我(?:来)?选(?:择)?(?:后)?提交|(?:不确定|拿不准|没定|没确定|有疑问|有分歧|待定).{0,20}(?:问我|我来选|我选|我定|找我确认)|(?:先问我|让我选|由我选|给我选项)/u.test(
    message
  );
}
