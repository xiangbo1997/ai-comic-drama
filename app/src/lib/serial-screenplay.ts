import { z } from "zod";
import { parseLooseJSON } from "./json-repair";
import { WritingScriptTextZ } from "./screenplay/contracts";
import { estimateSpeechSeconds } from "./shot-timing";
import { QUALITY_RULES } from "./screenplay/quality-review";

export type SerialDraft = { episode: number; title: string; text: string };
export function readSerialBatch(raw: string, numbers: number[]): SerialDraft[] {
  const text = raw
    .trim()
    .replace(/\r\n?/g, "\n")
    .replace(
      /^[ \t]*(?:#{1,6}[ \t]*)?(?:\*\*)?第[ \t]*(\d+)[ \t]*集[ \t]*《([^《》\n]{1,100})》(?:\*\*)?[ \t]*$/gmu,
      "第$1集《$2》"
    );
  const headings = [
    ...text.matchAll(/^第(\d+)集《([^《》\n]{1,100})》[ \t]*$/gmu),
  ];
  if (
    !numbers.length ||
    headings.length !== numbers.length ||
    headings[0].index !== 0
  )
    throw Error("剧本返回集数或标题格式不完整，请重试当前批次。");
  const seen = new Set<string>();
  return headings.map((heading, i) => {
    const episode = Number(heading[1]);
    const body = text
      .slice(heading.index + heading[0].length, headings[i + 1]?.index)
      .trim();
    if (
      episode !== numbers[i] ||
      seen.has(body) ||
      /^[ \t#*]*第[ \t]*\d+[ \t]*集/mu.test(body) ||
      !WritingScriptTextZ.safeParse(body).success ||
      !/^△\s*\S/mu.test(body) ||
      !serialDialogue(body)
    )
      throw Error(
        `第 ${numbers[i]} 集正文缺失、重复或顺序不符，请重新生成本批。`
      );
    seen.add(body);
    return { episode, title: heading[2], text: body };
  });
}

function serialDialogue(text: string) {
  return [...text.matchAll(/^([^△【\s：:]{1,18})[：:]\s*([^\n]+)/gmu)]
    .filter(
      ([, name]) =>
        !/^(出场人物|道具|内景|外景|场景|时间|地点|人物)$/u.test(name)
    )
    .map(([, , speech]) => speech.replace(/（[^）]*）/gu, ""))
    .join("\n");
}

export function serialSpeechSeconds(text: string) {
  return Math.ceil(estimateSpeechSeconds(serialDialogue(text)));
}

const auditItem = z.object({
  episode: z.number().int().positive(),
  quote: z.string().trim().min(4).max(160),
  verdict: z.string().trim().min(4).max(500),
  fix: z.string().trim().max(600),
});
export type SerialAuditItem = z.infer<typeof auditItem>;
// 仅含本地校验结果，允许随同一稿的重试请求反馈，不携带模型原文。
export class SerialAuditError extends Error {}
export function readSerialAudit(raw: string, drafts: SerialDraft[]) {
  let report: unknown;
  try {
    report = parseLooseJSON(raw);
  } catch {
    throw new SerialAuditError(
      "审读报告不是完整的 JSON 对象，请重新提交逐集报告。"
    );
  }
  const result = z
    .object({
      items: z.array(
        auditItem.extend({
          line: z.number().int().min(2).optional(),
          quote: auditItem.shape.quote.optional(),
        })
      ),
    })
    .safeParse(report);
  if (!result.success) {
    const [, index, field] = result.error.issues[0].path;
    const problem =
      typeof index === "number" &&
      drafts[index] &&
      typeof field === "string" &&
      ["line", "episode", "quote", "verdict", "fix"].includes(field)
        ? `第 ${drafts[index].episode} 集的 ${field} 字段不符合格式`
        : "items 必须为逐集报告数组";
    throw new SerialAuditError(`审读报告无效，${problem}，请重试审读。`);
  }
  if (!drafts.length || result.data.items.length !== drafts.length)
    throw new SerialAuditError(
      `审读报告应有 ${drafts.length} 集，收到 ${result.data.items.length} 条，请按顺序逐集提交。`
    );
  return result.data.items.map(({ line, quote, ...item }, i) => {
    const draft = drafts[i];
    // 新审读只传行号，原文由当前稿提取。旧报告仍按逐字引文校验。
    if (item.episode !== draft.episode)
      throw new SerialAuditError(
        `审读报告第 ${i + 1} 条应为第 ${draft.episode} 集，请按集序提交。`
      );
    const lines = serialLines(draft.text);
    const evidence = line ? lines[line - 1] : quote;
    if (!evidence || !auditItem.shape.quote.safeParse(evidence).success)
      throw new SerialAuditError(
        `审读第 ${draft.episode} 集的行号或证据无效，请选第 2 至 ${lines.length} 行中一条 4 至 160 字的动作或对白。`
      );
    if (
      (quote !== undefined && quote !== evidence) ||
      !draft.text.includes(evidence)
    )
      throw new SerialAuditError(
        `审读第 ${draft.episode} 集的引文不匹配，请只返回原文行号。`
      );
    return auditItem.parse({ ...item, quote: evidence });
  });
}

const dimensions = Object.keys(QUALITY_RULES);
const rating = z.object({
  key: z.string(),
  score: z.number().int().min(0).max(10),
  quote: z.string().optional(),
  episode: z.number().int().positive(),
  line: z.number().int().positive(),
  related: z
    .object({
      episode: z.number().int().positive(),
      line: z.number().int().min(2),
      quote: z.string().optional(),
    })
    .optional(),
  reason: z.string().trim().min(6).max(600),
  improve: z.string().trim().max(300),
});
export function serialLines(text: string) {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

// 从修订意见里的相邻字词找跨集线索。只引用当前原文，不把匹配当成事实或采纳依据。
export function serialRepairReferences(
  drafts: SerialDraft[],
  feedback: Pick<SerialAuditItem, "episode" | "fix">[]
) {
  const terms = (s: string) =>
    new Set([...s.matchAll(/(?=([\p{L}\p{N}]{2}))/gu)].map((m) => m[1]));
  const rows = drafts.flatMap(({ episode, text }) =>
    serialLines(text)
      .slice(1)
      .map((quote, i) => ({
        source: { episode, line: i + 2, quote },
        words: terms(quote.replace(/^[^△：:\s]{1,18}[：:]/u, "")),
      }))
  );
  const hits = new Set<(typeof rows)[number]>();
  for (const { episode, fix } of feedback) {
    const words = terms(fix);
    if (!words.size) continue;
    const matches = rows
      .filter((r) => r.source.episode !== episode)
      .map((row) => {
        let score = 0;
        for (const term of row.words) if (words.has(term)) score++;
        return { row, score };
      })
      .filter((m) => m.score > 0)
      .sort((a, b) => b.score - a.score);
    const seen = new Set<number>();
    for (const { row, score } of matches) {
      if (seen.size >= 3 || hits.size >= 16 || score * 2 < matches[0].score)
        break;
      if (seen.has(row.source.episode)) continue;
      seen.add(row.source.episode);
      hits.add(row);
    }
  }
  return rows.filter((r) => hits.has(r)).map((r) => r.source);
}

export function readSerialRatings(raw: string, drafts: SerialDraft[]) {
  return readSerialRatingGroup(raw, drafts, dimensions);
}

// 分组盲评在合并前也要核验分值和原文，旧报告仍可用单处引文读取。
export function readSerialRatingGroup(
  raw: string,
  drafts: SerialDraft[],
  keys: string[],
  requireRelated = false
) {
  const parsed = z
    .object({ ratings: z.array(rating) })
    .safeParse(parseLooseJSON(raw));
  if (
    !parsed.success ||
    parsed.data.ratings.length !== keys.length ||
    !keys.every((key) => parsed.data.ratings.some((r) => r.key === key))
  )
    throw Error("审读未覆盖十个维度，请重新核对。");
  type Evidence = z.infer<typeof rating> & {
    quote: string;
    related?: { episode: number; line: number; quote: string };
  };
  return parsed.data.ratings.map<Evidence>((r) => {
    const draft = drafts.find((d) => d.episode === r.episode);
    const quote = draft && serialLines(draft.text)[r.line - 1];
    if (
      !quote ||
      r.line < 2 ||
      (r.quote !== undefined && r.quote !== quote) ||
      (r.score < 9 && !r.improve)
    )
      throw Error("审读证据或低分修法不完整，请重试。");
    if (!r.related) {
      if (requireRelated) throw Error("审读缺少关联引文，请重试。");
      const { key, score, episode, line, reason, improve } = r;
      return { key, score, episode, line, reason, improve, quote };
    }
    const related = r.related;
    const other = drafts.find((d) => d.episode === related.episode);
    const second = other && serialLines(other.text)[related.line - 1];
    if (
      !second ||
      (related.quote !== undefined && related.quote !== second) ||
      (r.episode === related.episode && r.line === related.line)
    )
      throw Error("审读关联引文重复或越界，请重试。");
    return { ...r, quote, related: { ...related, quote: second } };
  });
}
export type SerialRatings = ReturnType<typeof readSerialRatings>;
export function serialMeetsTarget(ratings: SerialRatings) {
  return (
    ratings.length === dimensions.length &&
    dimensions.every((key) => ratings.some((r) => r.key === key)) &&
    ratings.every(
      (r) => Number.isInteger(r.score) && r.score >= 8 && r.score <= 10
    ) &&
    ratings.reduce((n, r) => n + r.score, 0) >= 90
  );
}

// JSON 已解码后仍可能残留字面量换行。只识别动作、角色前的分隔符，保留引号内的道具文字。
function restoreScriptLineBreaks(text: string) {
  return text.replace(
    /“[^”\n]*”|「[^」\n]*」|"[^"\n]*"|(?:\\r)?\\n[ \t]*(?=△|[\p{L}\p{N}·]{1,18}：)/gu,
    (part) => (part.startsWith("\\") ? "\n" : part)
  );
}

// 行号只对发给模型的当前版本有效，所有替换在同一份快照上执行，避免增删行造成偏移。
export function applySerialEdits(
  raw: string,
  drafts: SerialDraft[],
  scope: number[]
) {
  const parsed = z
    .object({
      edits: z
        .array(
          z.object({
            episode: z.number().int().positive(),
            line: z.number().int().positive(),
            text: z.string().trim().max(1500),
          })
        )
        .min(1),
    })
    .safeParse(parseLooseJSON(raw));
  if (!parsed.success || !scope.length) throw Error("审读返修缺少有效修改。");
  const edits = new Map<number, Map<number, string>>();
  for (const { episode, line, text } of parsed.data.edits) {
    const lines = edits.get(episode) ?? new Map<number, string>();
    if (
      !scope.includes(episode) ||
      lines.has(line) ||
      /^第\s*\d+\s*集/mu.test(text)
    )
      throw Error("审读返修包含重复或超出指定范围的修改。");
    lines.set(line, restoreScriptLineBreaks(text));
    edits.set(episode, lines);
  }
  const next = drafts.map((draft) => {
    const lines = edits.get(draft.episode);
    if (!lines) return draft;
    let number = 0;
    const text = draft.text
      .split("\n")
      .map((line) => {
        if (!line.trim()) return line;
        number++;
        return lines.get(number) ?? line;
      })
      .join("\n")
      .replace(/\n{3,}/gu, "\n\n")
      .trim();
    if (
      [...lines.keys()].some((n) => n > number) ||
      serialLines(text).join("\n") === serialLines(draft.text).join("\n")
    )
      throw Error("审读返修行号不符或未改动。");
    return readSerialBatch(`第${draft.episode}集《${draft.title}》\n${text}`, [
      draft.episode,
    ])[0];
  });
  if (
    scope.some((n) => !edits.has(n) || !drafts.some((d) => d.episode === n)) ||
    new Set(next.map((d) => d.text)).size !== next.length
  )
    throw Error("审读指定的分集漏改或重复。");
  return next;
}

// 导演只标记作者要求原样保留的台词。连续查找时不允许一句抵两句。
export function checkSerialDialogue(plan: string, draft: SerialDraft) {
  if (restoreScriptLineBreaks(draft.text) !== draft.text)
    return "动作或角色对白前含转义文字，请用真正的换行将动作与台词另起一行。";
  let from = 0;
  const lines = serialLines(draft.text);
  const locked = [...plan.matchAll(/^【原话(\d+)】([^\n]+)$/gmu)]
    .filter((m) => Number(m[1]) === draft.episode)
    .map((m) => m[2].trim());
  // 只校验本集已知说话人。道具和复述中的角色名不代表切换声源。
  const speaker = /^([^△【\s：:]{1,18})[：:]/u;
  const speakers = new Set(
    lines.flatMap((line) => line.match(speaker)?.[1] ?? [])
  );
  for (const [index, line] of lines.entries()) {
    const label = line.match(speaker);
    if (!line.startsWith("△") && !label) {
      // 场次说明不计入口播。缺少说话人的句子必须交由编剧判断，不能猜角色。
      if (
        index > 0 &&
        !/^(?:内景|外景|内外景|场景|【)/u.test(line) &&
        /[。！？!?…]$/u.test(line)
      )
        return `第 ${index + 1} 行缺少角色名或动作标记，请补齐说话人或在动作前加△。`;
      continue;
    }
    const outsideQuotes = line.replace(/“[^”]*”|「[^」]*」|"[^"]*"/gu, " ");
    for (const [, name] of outsideQuotes.matchAll(
      /[。！？!?…]\s*([^△【\s：:]{1,18})[：:]/gu
    )) {
      if (speakers.has(name))
        return "请将" + name + "的对白另起一行，保留说话人。";
    }
    // 短句可以连说。完整长句的重复交给编剧核实，不自行删除原文。
    if (
      label &&
      lines[index - 1] === line &&
      line.slice(label[0].length).replace(/[^\p{L}\p{N}]/gu, "").length >= 8 &&
      locked.filter((quote) => quote === line).length < 2
    )
      return `第 ${index + 1} 行与上句对白重复，请核对，刻意复说时用表演动作区分。`;
  }
  for (const quote of locked) {
    const index = lines.indexOf(quote, from);
    if (index < 0)
      return (
        "本集未依次保留指定原话，请逐行核准说话人和原文。" + locked.join("\n")
      );
    from = index + 1;
  }
  return "";
}

// 评分引用的位置可能是后果，修复位置可以在更早的铺垫集。只允许从当前稿取证。
export function readSerialDirection(raw: string, drafts: SerialDraft[]) {
  const result = z
    .object({
      instructions: z.string().trim().min(4).max(3000),
      revisions: z
        .array(
          z.object({
            episode: z.number().int().positive(),
            line: z.number().int().min(2),
            fix: auditItem.shape.fix.min(4),
          })
        )
        .min(1)
        .max(drafts.length),
    })
    .safeParse(parseLooseJSON(raw));
  if (!result.success) throw Error("审读返修定位缺少有效指令，请重新核对。");
  const seen = new Set<number>();
  const pending = result.data.revisions
    .map(({ episode, line, fix }) => {
      const draft = drafts[episode - 1];
      const quote = draft && serialLines(draft.text)[line - 1];
      if (!quote || draft.episode !== episode || seen.has(episode))
        throw Error("审读返修定位重复或越界，请重新核对。");
      seen.add(episode);
      return {
        episode,
        quote,
        fix,
        verdict: "主 Agent 根据全剧评分和前后集核对修订位置。",
      };
    })
    .sort((a, b) => a.episode - b.episode);
  return { pending, instructions: result.data.instructions };
}
