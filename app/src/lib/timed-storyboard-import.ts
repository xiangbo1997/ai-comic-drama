import {
  downloadableTimedDocument,
  readTimedStoryboardFile,
} from "@/lib/timed-storyboard-file";
import {
  parseBoardTable,
  timedDocumentSchema,
  validateStoryboardDocument,
  storyboardSource,
  type StoryboardMode,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import {
  readScreenplayStoryboardSource,
  TIMED_SOURCE_LIMIT,
} from "@/lib/screenplay/storyboard-source";

/** 首页和编辑页共用。这些文件都能直接上传，不用作者选格式。 */
export const STORYBOARD_FILE_TYPES = ".txt,.md,.docx,.json,.csv,.zip";
export const STORYBOARD_FILE_HINT =
  "支持剧本（TXT、MD、DOCX）、互动剧本（JSON）和分镜表（CSV、JSON、ZIP）。";

const MB = 1024 * 1024;
const csvColumns = ["集", "场次", "场景", "开始", "结束", "画面"];

/** 按内容认格式。认不出结构的文字一律当普通剧本。 */
export function detectStoryboardFormat(raw: string): StoryboardMode {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (/^[[{]/.test(text)) {
    try {
      const value: unknown = JSON.parse(text);
      if (Array.isArray(value)) return "table";
      if (value && typeof value === "object") {
        if ("nodes" in value && "start" in value) return "interactive";
        if ("boards" in value) return "table";
      }
    } catch {
      // 不是 JSON，例如以“[”开头的剧本，按剧本读。
    }
    return "script";
  }
  const header = text.split(/\r?\n/, 1)[0];
  return header.includes(",") && csvColumns.every((key) => header.includes(key))
    ? "table"
    : "script";
}

/** 读取上传的文件，返回识别好的格式和原文。 */
export async function readStoryboardUpload(
  file: File
): Promise<{ mode: StoryboardMode; source: string; filename: string }> {
  const docx = /\.docx$/i.test(file.name);
  if (!/\.(txt|md|docx|json|csv|zip)$/i.test(file.name))
    throw new Error(`读不了这个文件。${STORYBOARD_FILE_HINT}`);
  if (file.size > (docx ? 20 : 4) * MB)
    throw new Error(
      docx ? "文件超过 20 MB，请分集上传" : "文件超过 4 MB，请分集上传"
    );
  const filename = file.name;
  if (/\.zip$/i.test(filename))
    return {
      mode: "table",
      source: JSON.stringify(await readTimedStoryboardFile(file), null, 2),
      filename,
    };
  let text: string;
  if (docx) {
    const { readWritingDocx } =
      await import("@/lib/screenplay/reference-import");
    text = await readWritingDocx(file);
  } else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer()
      );
    } catch {
      throw new Error("文件不是有效 UTF-8，请另存为 UTF-8 TXT 后重试。");
    }
  }
  const mode = detectStoryboardFormat(text);
  const source =
    mode === "script" ? readScreenplayStoryboardSource(text) : text;
  if (mode !== "table" && source.length > TIMED_SOURCE_LIMIT)
    throw new Error("原文超过 18 万字，请按章节分批导入。");
  return { mode, source, filename };
}

/** 把识别好的原文做成一份分镜文档。只做校验，不保存。 */
export function importedStoryboard(
  current: TimedDocument,
  upload: { mode: StoryboardMode; source: string; filename: string }
): TimedDocument {
  const { mode, source, filename } = upload;
  const backup =
    mode === "table" && source.trimStart().startsWith("{")
      ? timedDocumentSchema.safeParse(JSON.parse(source))
      : undefined;
  const document = backup?.success
    ? downloadableTimedDocument(backup.data)
    : timedDocumentSchema.parse({
        ...current,
        mode,
        filename,
        source: mode === "table" ? "" : source,
        boards: mode === "table" ? parseBoardTable(source) : [],
      });
  validateStoryboardDocument(document);
  if (document.mode === "table" && !document.boards.length)
    throw new Error("文件中没有可导入的分镜");
  if (
    document.mode !== "table" &&
    !storyboardSource(document).episodes.some(({ scenes }) =>
      scenes.some(({ lines }) => lines.length)
    )
  )
    throw new Error("没有读到可以拍的内容，请核对文件。");
  return document;
}
