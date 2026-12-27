import { paceSchema } from "@/lib/segment-planning";
import {
  timedDirectionSchema,
  suggestTimedBeat,
} from "@/lib/timed-storyboard-direction";
import { z } from "zod";

// 兼容旧回执的原始提示保持不变。只将传输层副本转换成要求全字段的结构。
export function strictStoryboardSchema(
  schema: Record<string, unknown>
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const name of [
    "type",
    "enum",
    "minimum",
    "maximum",
    "minItems",
    "maxItems",
  ]) {
    if (schema[name] !== undefined) result[name] = schema[name];
  }
  if (Array.isArray(schema.anyOf))
    result.anyOf = schema.anyOf.map(strictStoryboardSchema);
  if (schema.type === "object") {
    const props = schema.properties as Record<string, Record<string, unknown>>;
    const required = new Set((schema.required ?? []) as string[]);
    result.additionalProperties = false;
    result.required = Object.keys(props);
    result.properties = Object.fromEntries(
      Object.entries(props).map(([key, value]) => {
        const field = strictStoryboardSchema(value);
        return [
          key,
          required.has(key) ? field : { anyOf: [field, { type: "null" }] },
        ];
      })
    );
  }
  if (schema.type === "array")
    result.items = strictStoryboardSchema(
      schema.items as Record<string, unknown>
    );
  return result;
}

export class PlanProblem extends Error {
  constructor(
    message: string,
    readonly shot?: number,
    readonly field?: string
  ) {
    super(message);
  }
}

// 只修复结构符号，不全局替换中文引号、注释、URL 或字符串里的逗号。未闭合的字符串和缺内容的对象仍拒绝。
export function readStoryboardJSON(response: string) {
  const start = response.indexOf("{");
  if (start < 0 || response.length > 1_000_000)
    throw new PlanProblem("返回格式不完整");
  const candidate = response
    .slice(start)
    .trim()
    .replace(/\x60\x60\x60\s*$/, "")
    .trim();
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    const stack: string[] = [];
    let result = "",
      quote = "",
      last = "",
      end = 0;
    for (let i = 0; i < candidate.length; i++) {
      const c = candidate[i];
      if (quote) {
        if (c === "\\") {
          const next = candidate[++i];
          if (next === undefined) break;
          result += quote === "'" && next === "'" ? "'" : "\\" + next;
        } else if (c === quote) {
          result += '"';
          quote = "";
          last = '"';
        } else if (c === '"') result += '\\"';
        else if (c.charCodeAt(0) < 32) result += JSON.stringify(c).slice(1, -1);
        else result += c;
        continue;
      }
      if (/\s/u.test(c)) {
        // 保留数字、字面量之间的分隔，避免把 1 2 当成 12。
        if (last !== ",") result += " ";
        continue;
      }
      if (c === '"' || c === "“" || c === "＂" || c === "'") {
        quote = c === "“" ? "”" : c;
        result += '"';
        continue;
      }
      if (c === "{" || c === "[") {
        if (last === "}" && c === "{" && stack.at(-1) === "]") result += ",";
        stack.push(c === "{" ? "}" : "]");
        if (stack.length > 32) throw new PlanProblem("返回格式层级过深");
      }
      if (c === "}" || c === "]") {
        if (stack.pop() !== c)
          throw new PlanProblem("返回格式不完整，括号不匹配，位置 " + (i + 1));
        if (last === ",") result = result.slice(0, -1);
        if (!stack.length) {
          end = i + 1;
          result += c;
          break;
        }
      }
      last = c === "，" ? "," : c === "：" ? ":" : c;
      result += last;
    }
    if (!quote && !end && (last === "]" || last === "}"))
      result += stack.reverse().join("");
    if (quote || (end && /[{}\[\]]/u.test(candidate.slice(end))))
      throw new PlanProblem("返回格式不完整，请返回唯一完整对象");
    try {
      return JSON.parse(result) as unknown;
    } catch (e) {
      const position =
        e instanceof Error
          ? e.message.match(/position (\d+)/u)?.[1]
          : undefined;
      throw new PlanProblem(
        "返回格式不完整" +
          (position ? "，请核对结构符号，位置 " + position : "")
      );
    }
  }
}

const draftShot = z
  .object({ units: z.array(z.string().trim().min(1)).min(1) })
  .passthrough();
const draftPlan = z.object({
  scenes: z
    .array(
      z
        .object({ id: z.string(), shots: z.array(draftShot).min(1).max(150) })
        .passthrough()
    )
    .length(1),
});
const beatAliases: Record<string, string> = {
  冲突: "conflict",
  情绪爆发: "outburst",
  爆发: "outburst",
  信息揭示: "reveal",
  揭示: "reveal",
  关键道具: "prop",
  道具: "prop",
  反转: "reversal",
  悬念: "suspense",
  反应: "reaction",
  人物反应: "reaction",
  铺垫: "setup",
};
const beatSchema = timedDirectionSchema.shape.beat;

// 只在模型入口规范可选分类，不碰正文、表演、来源、机位和时长字段。
export function normalizeLabels(raw: unknown) {
  if (
    !raw ||
    typeof raw !== "object" ||
    !("scenes" in raw) ||
    !Array.isArray(raw.scenes)
  )
    return;
  const shots = raw.scenes[0]?.shots;
  if (!Array.isArray(shots)) return;
  for (const shot of shots) {
    if (!shot || typeof shot !== "object") continue;
    const d = shot.direction;
    if (!d || typeof d !== "object") continue;
    for (const key of [
      "beat",
      "cutReason",
      "acting",
      "motion",
      "reference",
      "speechRate",
    ]) {
      if (d[key] === null) delete d[key];
    }
    if (
      shot.pace === null ||
      (typeof shot.pace === "string" &&
        !paceSchema.safeParse(shot.pace).success)
    )
      delete shot.pace;
    if (typeof d.beat === "string") {
      const label = d.beat.trim().toLowerCase();
      const known = beatSchema.safeParse(beatAliases[label] ?? label);
      d.beat = known.success
        ? known.data
        : suggestTimedBeat(
            [d.intent, d.performance, shot.visual]
              .filter((s) => typeof s === "string")
              .join(" "),
            d.role === "reaction"
          );
    }
    if (
      typeof d.motion === "string" &&
      !timedDirectionSchema.shape.motion.safeParse(d.motion).success
    )
      delete d.motion;
    if (
      typeof d.reference === "string" &&
      !timedDirectionSchema.shape.reference.safeParse(d.reference).success
    )
      delete d.reference;
  }
}

type Unit = { id: string };
export function localCorrection(
  response: string,
  index: number,
  sceneId: string,
  units: Unit[],
  shotOffset: number
) {
  const parsed = draftPlan.safeParse(readStoryboardJSON(response));
  if (!parsed.success) return;
  const scene = parsed.data.scenes[0];
  const shots = scene.shots,
    shot = shots[index];
  if (scene.id !== sceneId || !shot || shots.length < 2) return;
  const ids = shots.flatMap((s) => s.units);
  if (ids.length !== units.length || ids.some((id, i) => id !== units[i].id))
    return;
  const selected = units.filter((u) => shot.units.includes(u.id));
  const neighbor = (i: number) => {
    const item = shots[i];
    if (!item) return;
    return { visual: item.visual, continuity: item.continuity };
  };
  const correction = {
    number: shotOffset + index + 1,
    shot,
    previous: neighbor(index - 1),
    next: neighbor(index + 1),
    anchor: scene.anchor,
    axis: scene.axis,
  };
  if (JSON.stringify(correction).length > 12000) return;
  return {
    correction,
    selected,
    merge(reply: string) {
      const fix = draftPlan.safeParse(readStoryboardJSON(reply));
      if (!fix.success || fix.data.scenes[0].id !== sceneId)
        throw new PlanProblem("补正返回格式或场号不符");
      const replacement = fix.data.scenes[0].shots;
      if (
        JSON.stringify(replacement.flatMap((s) => s.units)) !==
        JSON.stringify(shot.units)
      )
        throw new PlanProblem("补正镜头的原文顺序不符");
      shots.splice(index, 1, ...replacement);
      return JSON.stringify(parsed.data);
    },
  };
}
