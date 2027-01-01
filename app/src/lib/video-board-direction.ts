import { identitySchema } from "./episode-identity";
import { z } from "zod";
import {
  directionStateSchema,
  timedEvidenceLayersSchema,
  timedDirectionCuesSchema,
  formatTimedDirectionCues,
} from "./timed-storyboard-direction";
import { actorPlacement, propPlacement } from "./shot-continuity";
import {
  characterReferenceSchema,
  dialogueLineSchema,
} from "./dialogue-contract";

export const VIDEO_BOARD_MAX_SHOTS = 150;
const short = z.string().max(200).optional();
const detail = z.string().max(1200).optional();

const label = z.string().trim().min(1).max(200);
// 导演预期单独保存。此处绝不接受候选的实测边界、审片结论或“已通过”标记。
export const continuityPlanSchema = z
  .object({
    version: z.literal(1),
    cast: z.array(identitySchema).max(150),
    visible: z.array(label).max(50),
    props: z.array(label).max(50),
    speaker: label.optional(),
    speakerId: label.optional(),
    dialogue: z.string().min(1).max(4000).optional(),
    // 逐句保留原署名、说话人、对白类型和镜内时间窗。
    dialogueLines: z.array(dialogueLineSchema).max(30).optional(),
    // 说话人的年龄段和性别，如“老年女声”。导入时从角色资料写入，旧卡没有这一项。
    voices: z
      .array(
        z
          .object({ characterId: label, text: z.string().min(1).max(20) })
          .strict()
      )
      .max(50)
      .optional(),
    // 身份参考与同场服装参考分开锁定，不能用一张身份图代替造型依据。
    characterReferences: z.array(characterReferenceSchema).max(50).optional(),
    action: z.string().max(4000).optional(),
    visual: z.string().max(3000).optional(),
    sound: z.string().max(600).optional(),
    audioMode: z.enum(["native", "post_dub"]).optional(),
    evidenceLayers: timedEvidenceLayersSchema.optional(),
    postText: z.array(z.string().max(500)).max(8).optional(),
    performanceMs: z.number().int().nonnegative().optional(),
    measuredSpeechMs: z.number().int().positive().optional(),
    pauseMs: z.number().int().nonnegative().optional(),
    speechRate: z.number().min(2).max(7).optional(),
    offscreenBefore: directionStateSchema.optional(),
    offscreenAfter: directionStateSchema.optional(),
    locationId: label.optional(),
    continuityGroupId: label.optional(),
    previousShotId: label.optional(),
    sourceLine: z.number().int().positive().optional(),
  })
  .strict();
export type ContinuityPlan = z.infer<typeof continuityPlanSchema>;
const shotSchema = z
  .object({
    // 允许保存尚未分配好的时长，提交前再与片段总时长一起校验。
    seconds: z.number().optional(),
    referenceIds: z.array(z.string().min(1).max(160)).max(80).optional(),
    continuityPlan: continuityPlanSchema.optional(),
    stateBefore: directionStateSchema.optional(),
    stateAfter: directionStateSchema.optional(),
    cues: timedDirectionCuesSchema.optional(),
    intent: detail,
    blocking: z.string().max(12000).optional(),
    props: z.string().max(6000).optional(),
    size: short,
    position: short,
    axis: z.enum(["A", "B", "neutral"]).optional(),
    movement: short,
    lens: short,
    composition: z.string().max(400).optional(),
    focus: short,
    light: short,
    performance: detail,
    cut: detail,
  })
  .strict();
export const videoBoardDirectionSchema = z
  .object({
    shots: z.array(shotSchema).min(1).max(VIDEO_BOARD_MAX_SHOTS),
  })
  .strict();
export type VideoBoardDirection = z.infer<typeof videoBoardDirectionSchema>;
export type VideoBoardShot = VideoBoardDirection["shots"][number];

export const directionFields = {
  intent: "导演意图",
  blocking: "角色站位与视线",
  props: "道具与状态",
  size: "景别",
  position: "机位",
  movement: "运镜",
  lens: "焦段",
  composition: "构图",
  focus: "对焦主体",
  light: "光线",
  performance: "表演节拍",
  cut: "切点与衔接",
} as const;
export const axisLabels = { A: "A 侧", B: "B 侧", neutral: "中性机位" };
const fieldNames = Object.keys(
  directionFields
) as (keyof typeof directionFields)[];

export function directedSeconds(shots: VideoBoardShot[]) {
  return (
    Math.round(
      shots.reduce((total, shot) => total + (shot.seconds ?? 0), 0) * 1000
    ) / 1000
  );
}

// 只编译画面可见描述，实例 ID 始终留在画板内。缺少镜末记录时不虚构放下或离场。
function stateText(shot: VideoBoardShot) {
  const { stateBefore: before, stateAfter: after } = shot;
  function changes<T extends { name: string; instanceId?: string }>(
    start: T[],
    end: T[],
    describe: (item: T) => string
  ) {
    const rest = new Set(end);
    const lines = start.map((item) => {
      const last = end.find((other) =>
        item.instanceId
          ? item.instanceId === other.instanceId
          : !other.instanceId && item.name === other.name
      );
      if (last) rest.delete(last);
      const from = describe(item),
        to = last && describe(last);
      return [item.name, from, to && to !== from && `镜末${to}`]
        .filter(Boolean)
        .join(" ");
    });
    for (const item of rest) lines.push(`${item.name} 镜末${describe(item)}`);
    return lines;
  }
  const space = (key: "light" | "background") => {
    const initial = before?.[key];
    const final = after?.[key];
    return [
      key === "light" && initial === shot.light ? undefined : initial,
      final && final !== initial && `镜末${final}`,
    ]
      .filter(Boolean)
      .join(" ");
  };
  const light = space("light");
  return [
    ...changes(
      before?.characters ?? [],
      after?.characters ?? [],
      actorPlacement
    ),
    ...changes(before?.props ?? [], after?.props ?? [], propPlacement),
    space("background"),
    light && `场景光线 ${light}`,
  ]
    .filter(Boolean)
    .join("；");
}

export function videoBoardDirectionIssue(
  direction: VideoBoardDirection | undefined,
  duration: number,
  references: { id: string; type: "image" | "voice" }[]
) {
  if (!direction) return null;
  const images = new Set(
    references.filter((ref) => ref.type === "image").map((ref) => ref.id)
  );
  for (const [i, shot] of direction.shots.entries()) {
    if (shot.referenceIds?.some((id) => !images.has(id)))
      return `镜头 ${i + 1} 的参考图已移除，请在导演设置中清除失效关联并重新选图。`;
    if (
      shot.seconds !== undefined &&
      (shot.seconds < 0.001 ||
        shot.seconds > 60 ||
        Math.round(shot.seconds * 1000) / 1000 !== shot.seconds)
    )
      return `请在导演设置中将镜头 ${i + 1} 的时长设为 0.001 到 60 秒，最多保留三位小数，或留空自动分配。`;
    const audio = shot.cues?.audio;
    if (audio) {
      const { speechStartMs: start, speechEndMs: end } = audio;
      if (
        (start === undefined) !== (end === undefined) ||
        (start !== undefined &&
          end !== undefined &&
          (audio.delivery === "silent" ||
            end <= start ||
            end > Math.round((shot.seconds ?? duration) * 1000)))
      )
        return `镜头 ${i + 1} 的对白时间窗超出镜长或不完整，请调整对白起止时间或镜头时长。`;
    }
    const dialogueLines = shot.continuityPlan?.dialogueLines;
    if (dialogueLines?.length) {
      const ids = new Set<string>();
      const durationMs = Math.round((shot.seconds ?? duration) * 1000);
      for (const line of dialogueLines) {
        if (ids.has(line.id))
          return `镜头 ${i + 1} 的对白行 ID 重复，请逐句保留唯一标识。`;
        ids.add(line.id);
        if (
          line.endMs <= line.startMs ||
          line.endMs > durationMs ||
          line.startMs < 0
        )
          return `镜头 ${i + 1} 的逐句对白时间窗超出镜长，请重新拆分对白任务。`;
      }
    }
    if (
      [
        ...fieldNames.map((name) => shot[name]),
        stateText(shot),
        shot.cues && formatTimedDirectionCues(shot.cues),
      ].some((value) => /[@＠]|\[图\d+\]/u.test(value ?? ""))
    )
      return `镜头 ${i + 1} 的导演设置里请使用素材名称，移除手填的 @ 或图号，在本镜参考图中勾选素材。`;
  }
  const total = directedSeconds(direction.shots);
  if (total > duration)
    return `各镜头加起来 ${total} 秒，超过这一段的 ${duration} 秒，请缩短镜头或把这一段改长。`;
  if (
    total === duration &&
    direction.shots.some((shot) => shot.seconds === undefined)
  )
    return "这一段的时间已经排满，请给没写时长的镜头留出时间，或去掉多余的镜头。";
  return null;
}

// 镜头只记录本卡引用 ID。起画重排、去重或前卡占位后，统一按实际附件槽位输出。
export function compileVideoBoardDirection(
  direction: VideoBoardDirection | undefined,
  slots: Map<string, number>
) {
  if (!direction) return "";
  const lines = direction.shots
    .map((shot, i) => {
      const numbers = [
        ...new Set(
          shot.referenceIds?.map((id) => slots.get(id)).filter(Boolean)
        ),
      ];
      const fields = [
        shot.seconds !== undefined && `${shot.seconds}秒`,
        numbers.length &&
          `本镜参考${numbers.map((slot) => `[图${slot}]`).join("")}`,
        shot.axis && `轴线${axisLabels[shot.axis]}`,
        stateText(shot),
        shot.cues && formatTimedDirectionCues(shot.cues),
        ...fieldNames.map((name) => {
          const value = shot[name]?.trim();
          return value && `${directionFields[name]}：${value}`;
        }),
      ].filter(Boolean);
      return fields.length ? `镜头${i + 1}：${fields.join("；")}` : "";
    })
    .filter(Boolean);
  if (!lines.length) return "";
  const constraints = direction.shots.some(
    (s) => s.stateBefore || s.stateAfter || s.cues
  )
    ? "\n连戏要求：沿用已确认人物的脸型、年龄、发型、服装和场景。未写明变化时保持视线、站位及持物手，出框不改变持有关系。避免多余人物、手指畸形、肢体穿模、道具瞬移、无动机运镜、背景突变、乱码字幕、无关文字及水印。"
    : "";
  return `导演设置（按正文镜头顺序执行）\n${lines.join("\n")}${constraints}`;
}

const heading =
  /(?:镜头|分镜)[ \t]*[一二三四五六七八九十百零\d]+[ \t]*(?:[（(][^）)\r\n]{1,40}[）)][ \t]*[：:]?|[：:])/u;

export function videoBoardShotSections(prompt: string) {
  const starts = [...prompt.matchAll(new RegExp(heading.source, "gu"))].map(
    (match) => match.index
  );
  return starts.map((start, i) => prompt.slice(start, starts[i + 1]).trim());
}

export function videoBoardShotLine(line: string) {
  return line.trimStart().search(heading) === 0;
}
