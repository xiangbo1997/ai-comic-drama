import { z } from "zod";

export const TIMED_SOURCE_LIMIT = 180000;

const episodeHeading =
  /^\s*(?:#{1,6}[ \t]+)?(?:第\s*[\d零一二两三四五六七八九十百]+\s*[集章场段][^\r\n]*|(?:EP|Episode)\s*\d+[^\r\n]*)\r?\n/iu;
const exportHeading = /^第(\d+)(?:集|场|段) · (.+)$/u;
const exportManifest = "——导出版本清单——";

export type StoryboardScreenplayUnit = {
  key: string;
  order: number;
  title: string;
  unitType: "episode" | "scene" | "segment";
};

export function screenplayBody(text: string) {
  return text.trim().replace(episodeHeading, "").trim();
}

export function screenplayStoryboardBlock(
  order: number,
  title: string,
  text: string
) {
  const body = screenplayBody(text);
  return body ? `第${order}集 ${title.replace(/[\r\n]+/g, " ")}\n${body}` : "";
}

const screenplayBackupSchema = z.object({
  schemaVersion: z.literal(1),
  storyboardSource: z.string().min(1).optional(),
  artifacts: z
    .array(
      z.object({
        kind: z.string(),
        unitKey: z.string(),
        text: z.string(),
      })
    )
    .max(100),
});

export function readScreenplayStoryboardSource(raw: string) {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (text.startsWith("{")) {
    let result: z.infer<typeof screenplayBackupSchema>;
    try {
      result = screenplayBackupSchema.parse(JSON.parse(text));
    } catch {
      throw new Error(
        "无法读取剧本 JSON，请选择剧本撰写导出的 JSON，或改用 UTF-8 TXT。"
      );
    }
    if (result.storyboardSource) return result.storyboardSource;
    // 旧版备份保留了顺序和单元键，但没有单元标题。
    const scripts = result.artifacts.filter(
      ({ kind, text }) => kind === "script" && text.trim()
    );
    if (!scripts.length)
      throw new Error("剧本备份没有已保存正文。\n请从剧本撰写导出正文后重试。");
    return scripts
      .map(({ unitKey, text }, index) => {
        const order = Number(unitKey.match(/\d+$/)?.[0]) || index + 1;
        return screenplayStoryboardBlock(order, "", text);
      })
      .filter(Boolean)
      .join("\n\n");
  }

  const lines = text.split(/\r\n|\n|\r/);
  const manifest = lines.lastIndexOf(exportManifest);
  if (
    manifest < 0 ||
    !/^导出已有\d+个正文单元 · 作品版本\d+$/.test(lines[1] ?? "")
  )
    return text;
  // 导出的报告会附带作品名、单元标题和版本清单。入分镜时只取剧本段落。
  const units: Array<{ order: number; title: string; lines: string[] }> = [];
  let current: (typeof units)[number] | undefined;
  for (const line of lines.slice(4, manifest)) {
    const match = line.match(exportHeading);
    if (match) {
      current = { order: Number(match[1]), title: match[2], lines: [] };
      units.push(current);
    } else {
      current?.lines.push(line);
    }
  }
  return units
    .map((unit) =>
      screenplayStoryboardBlock(unit.order, unit.title, unit.lines.join("\n"))
    )
    .filter(Boolean)
    .join("\n\n");
}

export function screenplayStoryboardHref(writingId: string, unitKey?: string) {
  const query = new URLSearchParams({ writing: writingId });
  if (unitKey) query.set("unitKey", unitKey);
  return `/storyboards?${query}`;
}
