import { z } from "zod";
import { defaultWritingSettings, WritingSpecificationZ } from "./contracts";
import { readWritingTextExport } from "./storyboard-source";
import type { WritingSpecification } from "./types";

export const SCREENPLAY_IMPORT_BYTES = 2_500_000;
const ScriptTextZ = z
  .string()
  .max(100_000)
  .refine(
    (text) => !!text.trim() && !/[\x00-\x08\x0B\x0C\x0E-\x1F]/u.test(text)
  );
const ScriptUnitZ = z.object({
  order: z.number().int().min(1).max(300),
  title: z.string().trim().min(1).max(200),
  text: ScriptTextZ,
});
export const WritingScriptImportZ = z
  .object({
    title: z.string().trim().min(1).max(200),
    specification: WritingSpecificationZ,
    units: z.array(ScriptUnitZ).min(1).max(300),
    /** 第一集标题前的梗概、人物表等说明，存为作品说明，不排进正文。 */
    notes: z.string().trim().min(1).max(20_000).optional(),
  })
  .refine(({ units, specification }) => {
    const limit =
      specification.medium === "film"
        ? specification.sceneCount
        : specification.medium === "spoken_ad"
          ? specification.segmentCount
          : specification.episodeCount;
    return (
      new Set(units.map(({ order }) => order)).size === units.length &&
      units.every(({ order }) => order <= limit)
    );
  });

export type WritingScriptImport = z.infer<typeof WritingScriptImportZ>;

const MediumZ = z.enum(["short_drama", "film", "spoken_ad"]);
const DownloadedScriptZ = z.object({
  schemaVersion: z.literal(1),
  title: z.string().trim().min(1).max(200),
  medium: MediumZ,
  specification: WritingSpecificationZ.optional(),
  scriptUnits: z.array(ScriptUnitZ).min(1).max(300).optional(),
  artifacts: z
    .array(
      z.object({
        kind: z.literal("script"),
        unitKey: z.string(),
        text: ScriptTextZ,
      })
    )
    .min(1)
    .max(300),
});

function importedSpecification(
  medium: WritingSpecification["medium"],
  lastOrder: number
): WritingSpecification {
  const defaults = defaultWritingSettings(medium).specification;
  if (defaults.medium === "film") return { ...defaults, sceneCount: lastOrder };
  if (defaults.medium === "spoken_ad")
    return { ...defaults, segmentCount: lastOrder };
  return { ...defaults, episodeCount: lastOrder };
}

export function parseWritingScriptDownload(
  value: unknown
): WritingScriptImport {
  const file = DownloadedScriptZ.safeParse(value);
  if (!file.success) throw new Error("请选择从剧本撰写下载的剧本 JSON 文件");
  const { title, medium, specification, scriptUnits, artifacts } = file.data;
  const unitLabel =
    medium === "film" ? "场" : medium === "spoken_ad" ? "段" : "集";
  const units =
    scriptUnits ??
    artifacts.map(({ unitKey, text }, index) => {
      const order = Number(unitKey.match(/(\d+)$/)?.[1]) || index + 1;
      return { order, title: `第 ${order} ${unitLabel}`, text };
    });
  const lastOrder = Math.max(...units.map(({ order }) => order));
  const result = WritingScriptImportZ.safeParse({
    title,
    specification: specification ?? importedSpecification(medium, lastOrder),
    units,
  });
  if (!result.success) throw new Error("剧本单元、顺序或正文超出导入范围");
  return result.data;
}

const episodeHeading =
  /^(?:#{1,6}\s+)?(?:第\s*([\d零一二两三四五六七八九十百]+)\s*[集章]|(?:EP|Episode)\s*0*(\d+))(?=$|[\s：:、.·\-—])/iu;

/** “第一集”“第 2 集”“EP03”各自成集。标题重复或只有一集时不拆。 */
export function splitScriptEpisodes(text: string) {
  const rows = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const starts = rows.flatMap((row, index) =>
    episodeHeading.test(row.trim()) ? [index] : []
  );
  if (starts.length < 2) return null;
  const units = starts.map((start, index) => {
    const heading = rows[start].trim();
    const match = heading.match(episodeHeading)!;
    return {
      order: chineseNumber(match[1] ?? match[2]),
      title: (
        heading.slice(match[0].length).replace(/^[\s：:、.·\-—]+/, "") ||
        `第 ${chineseNumber(match[1] ?? match[2])} 集`
      ).slice(0, 200),
      text: rows
        .slice(start + 1, starts[index + 1])
        .join("\n")
        .trim(),
    };
  });
  if (
    units.some(({ text, order }) => !text || order < 1 || order > 300) ||
    new Set(units.map(({ order }) => order)).size !== units.length
  )
    return null;
  const front = rows.slice(0, starts[0]).join("\n").trim();
  // 第一个集标题前已经开始写戏，说明前面也是正文，不能当说明收走。
  if (/^\s*(?:△|(?:场\s*)?\d+[-–—]\d+(?:\s|$))/mu.test(front)) return null;
  return {
    units: units.sort((a, b) => a.order - b.order),
    notes: front.slice(0, 20_000) || undefined,
  };
}

function chineseNumber(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  let total = 0;
  let digit = 0;
  for (const char of value.replace("两", "二")) {
    if (char === "百") {
      total += (digit || 1) * 100;
      digit = 0;
    } else if (char === "十") {
      total += (digit || 1) * 10;
      digit = 0;
    } else digit = digits.indexOf(char);
  }
  return total + digit;
}

export async function readWritingScriptFile(
  file: File
): Promise<WritingScriptImport> {
  if (/\.json$/i.test(file.name)) {
    if (file.size > SCREENPLAY_IMPORT_BYTES)
      throw new Error("剧本 JSON 文件过大，请分集下载和导入");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer()
    );
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new Error("无法读取剧本 JSON，请核对文件格式");
    }
    return parseWritingScriptDownload(value);
  }
  let text: string;
  if (/\.docx$/i.test(file.name)) {
    const { readWritingDocx } = await import("./reference-import");
    text = await readWritingDocx(file);
  } else if (/\.(txt|md)$/i.test(file.name)) {
    if (file.size > SCREENPLAY_IMPORT_BYTES)
      throw new Error("剧本文本过大，请分集导入");
    text = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer()
    );
  } else {
    throw new Error("请选择剧本 JSON、TXT、MD 或 DOCX 文件");
  }
  const exported = readWritingTextExport(text.trim());
  const split = exported ? null : splitScriptEpisodes(text);
  const units = split?.units ??
    exported?.map(({ order, title, lines }) => ({
      order,
      title,
      text: lines.join("\n").trim(),
    })) ?? [{ order: 1, title: "第 1 集", text }];
  const title =
    (exported ? text.split(/\r?\n/)[0] : file.name.replace(/\.[^.]+$/, ""))
      .trim()
      .slice(0, 200) || "导入剧本";
  const medium =
    exported && /^第\d+场 · /m.test(text)
      ? "film"
      : exported && /^第\d+段 · /m.test(text)
        ? "spoken_ad"
        : "short_drama";
  const result = WritingScriptImportZ.safeParse({
    title,
    specification: importedSpecification(
      medium,
      Math.max(...units.map(({ order }) => order))
    ),
    units,
    ...(split?.notes && { notes: split.notes }),
  });
  if (!result.success) throw new Error("正文为空、格式不正确或超过 10 万字符");
  return result.data;
}
