import {
  timedDocumentSchema,
  validateStoryboardDocument,
  type TimedDocument,
} from "@/lib/timed-storyboard";

const maxDocumentBytes = 4 * 1024 * 1024;

export async function readTimedStoryboardFile(
  file: File
): Promise<TimedDocument> {
  if (file.size > maxDocumentBytes) throw new Error("分镜文件超过 4 MB");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw: string;
  if (/\.zip$/i.test(file.name)) {
    const { BlobReader, ZipReader } = await import("@zip.js/zip.js");
    const archive = new ZipReader(new BlobReader(file), {
      strictness: "strict",
    });
    try {
      const files = (await archive.getEntries()).filter(
        (entry) => entry.filename === "storyboard.json"
      );
      const entry = files[0];
      if (
        files.length !== 1 ||
        entry.directory ||
        entry.encrypted ||
        entry.uncompressedSize > maxDocumentBytes
      )
        throw new Error("压缩包中需要一份有效的 storyboard.json");
      let size = 0;
      let decoded = "";
      await entry.getData(
        new WritableStream<Uint8Array>({
          write(chunk) {
            size += chunk.byteLength;
            if (size > maxDocumentBytes)
              throw new Error("分镜文件展开后超过 4 MB");
            decoded += decoder.decode(chunk, { stream: true });
          },
        }),
        { checkCrc32: true, useWebWorkers: false }
      );
      raw = decoded + decoder.decode();
    } finally {
      await archive.close();
    }
  } else if (/\.json$/i.test(file.name)) {
    raw = decoder.decode(await file.arrayBuffer());
  } else {
    throw new Error("请上传时间分镜下载的 JSON 或 ZIP 文件");
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error("无法读取 JSON，请重新下载分镜文件");
  }
  const parsed = timedDocumentSchema.safeParse(value);
  if (!parsed.success || !parsed.data.boards.length)
    throw new Error("文件中没有可导入的时间分镜");
  validateStoryboardDocument(parsed.data);
  return parsed.data;
}

export interface TimedStoryboardSource {
  scope: string;
  title: string;
  version: number;
  episodes: Array<{ id: string; title: string; shotCount: number }>;
}
