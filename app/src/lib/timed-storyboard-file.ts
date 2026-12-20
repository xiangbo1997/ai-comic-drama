import {
  timedDocumentSchema,
  validateStoryboardDocument,
  type TimedDocument,
  type TimedEpisode,
} from "@/lib/timed-storyboard";

const maxDocumentBytes = 4 * 1024 * 1024;

export function portableTimedEpisode(
  board: TimedEpisode,
  linked = !!board.assetSet
): TimedEpisode {
  const { assetSet: _, ...episode } = board;
  return {
    ...episode,
    scenes: board.scenes.map(({ assetIds, propAssets, ...scene }) => {
      if (!linked && !assetIds) return { ...scene, propAssets };
      // 旧套装的道具 ID 改为文件内编号，证据文字保留相同的道具引用。
      const names = new Set([
        ...(propAssets ?? []).map(({ name }) => name),
        ...scene.segments.flatMap(({ shots }) =>
          shots.flatMap(({ evidenceLayers }) =>
            (evidenceLayers ?? []).map(({ prop }) => prop)
          )
        ),
      ]);
      const refs = new Map(
        [...names].map((name, index) => [name, `prop-${index + 1}`])
      );
      return {
        ...scene,
        propAssets: propAssets?.map(({ name, assetId }) => ({
          name,
          assetId: refs.get(name) ?? assetId,
        })),
        segments: scene.segments.map((segment) => ({
          ...segment,
          shots: segment.shots.map((shot) => ({
            ...shot,
            evidenceLayers: shot.evidenceLayers?.map((layer) => ({
              ...layer,
              assetId: refs.get(layer.prop) ?? layer.assetId,
            })),
          })),
        })),
      };
    }),
  };
}

export function portableTimedDocument(document: TimedDocument): TimedDocument {
  const { sourceBasis: _, assetSet, ...contents } = document;
  return {
    ...contents,
    boards: contents.boards.map((board) =>
      portableTimedEpisode(board, !!(assetSet || board.assetSet))
    ),
  };
}

export function downloadableTimedDocument(
  document: TimedDocument
): TimedDocument {
  const { screenplay: _, ...contents } = portableTimedDocument(document);
  return contents;
}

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
  // 允许没有附带原稿的独立分镜文件进入视频画板。若文件声明了原稿，仍执行完整来源校验。
  if (parsed.data.mode === "table" || parsed.data.source.trim())
    validateStoryboardDocument(parsed.data);
  return downloadableTimedDocument(parsed.data);
}

export interface TimedStoryboardSource {
  scope: string;
  title: string;
  version: number;
  episodes: Array<{ id: string; title: string; shotCount: number }>;
}
