import { z } from "zod";

export const VIDEO_BOARD_MAX_SHOTS = 150;
const short = z.string().max(200).optional();
const detail = z.string().max(1200).optional();

const shotSchema = z
  .object({
    // 允许保存尚未分配好的时长，提交前再与片段总时长一起校验。
    seconds: z.number().optional(),
    referenceIds: z.array(z.string().min(1).max(160)).max(80).optional(),
    intent: detail,
    blocking: z.string().max(12000).optional(),
    props: z.string().max(6000).optional(),
    size: short,
    position: short,
    axis: z.enum(["A", "B", "neutral"]).optional(),
    movement: short,
    lens: short,
    composition: short,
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
    if (fieldNames.some((name) => /[@＠]|\[图\d+\]/u.test(shot[name] ?? "")))
      return `镜头 ${i + 1} 的导演设置里请使用素材名称，移除手填的 @ 或图号，在本镜参考图中勾选素材。`;
  }
  const total = directedSeconds(direction.shots);
  if (total > duration)
    return `导演设置中已分配 ${total} 秒，超过本卡 ${duration} 秒，请缩短镜头或调整本卡时长。`;
  if (
    total === duration &&
    direction.shots.some((shot) => shot.seconds === undefined)
  )
    return "本卡时长已用完，请为未设置时长的镜头留出时间，或移除多余镜头。";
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
        ...fieldNames.map((name) => {
          const value = shot[name]?.trim();
          return value && `${directionFields[name]}：${value}`;
        }),
      ].filter(Boolean);
      return fields.length ? `镜头${i + 1}：${fields.join("；")}` : "";
    })
    .filter(Boolean);
  return lines.length
    ? `导演设置（按正文镜头顺序执行）\n${lines.join("\n")}`
    : "";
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
