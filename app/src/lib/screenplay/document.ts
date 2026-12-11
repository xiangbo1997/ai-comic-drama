import { ZipArchive } from "archiver";
import { PassThrough } from "node:stream";
import type { WritingSnapshot, WritingArtifactKind } from "./types";
export function selectWritingExport(
  snapshot: WritingSnapshot,
  unitKey?: string,
  kind: WritingArtifactKind = "script"
) {
  const order = new Map(snapshot.units.map((unit) => [unit.key, unit.order]));
  const artifacts = snapshot.artifacts
    .filter(
      (a) =>
        a.kind === kind &&
        (!unitKey || a.unitKey === unitKey) &&
        !!a.revisionId &&
        !!a.text.trim() &&
        (a.unitKey === "global" || order.has(a.unitKey))
    )
    .sort((a, b) => (order.get(a.unitKey) ?? 0) - (order.get(b.unitKey) ?? 0));
  return {
    artifacts,
    manifest: artifacts.map((a) => ({
      artifactId: a.id,
      unitKey: a.unitKey,
      revisionId: a.revisionId,
      hash: a.contentHash,
      locked: a.locked,
      confirmed: a.confirmed,
      reviewStatus: a.stale ? "stale" : (a.review?.status ?? "unreviewed"),
    })),
  };
}
export function writingExportText(
  snapshot: WritingSnapshot,
  unitKey?: string,
  kind: WritingArtifactKind = "script"
) {
  const { artifacts, manifest } = selectWritingExport(snapshot, unitKey, kind);
  const lines = [
    snapshot.title,
    `导出已有${artifacts.length}个${kind === "script" ? "正文" : kind === "beats" ? "节拍" : "规划"}单元 · 作品版本${snapshot.version}`,
    "稿件状态与源版本见附录；AI文字审核不等于成片验证。",
    "",
  ];
  for (const a of artifacts) {
    const unit = snapshot.units.find((u) => u.key === a.unitKey);
    lines.push(
      unit
        ? `${unit.unitType === "episode" ? "第" + unit.order + "集" : unit.unitType === "scene" ? "第" + unit.order + "场" : "第" + unit.order + "段"} · ${unit.title}`
        : a.kind,
      a.text || JSON.stringify(a.content, null, 2),
      ""
    );
  }
  lines.push(
    "——导出版本清单——",
    ...manifest.map(
      (m) =>
        `${m.unitKey} | ${m.revisionId} | ${m.hash} | ${m.reviewStatus} | ${m.confirmed ? "已人工确认" : "未人工确认"}`
    )
  );
  return lines.join("\n");
}
const xml = (value: string) =>
  value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
/** 真实OOXML包；台词为蓝色，动作/场次和原始换行保留。 */
export async function createWritingDocx(text: string): Promise<Buffer> {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  const completion = new Promise<Buffer>((resolve, reject) => {
    stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
  const zip = new ZipArchive({ store: true });
  zip.on("error", (error) => stream.destroy(error));
  zip.pipe(stream);
  zip.append(
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    { name: "[Content_Types].xml" }
  );
  zip.append(
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    { name: "_rels/.rels" }
  );
  const paragraphs = text
    .split(/\r?\n/)
    .map((line) => {
      const dialogue =
        /^[^△\s][^：:\n]{0,30}[：:]/.test(line) &&
        !/^(人物|道具|场景|简介|稿件|导出|——)/.test(line);
      return `<w:p><w:r>${dialogue ? '<w:rPr><w:color w:val="2563EB"/></w:rPr>' : ""}<w:t xml:space="preserve">${xml(line)}</w:t></w:r></w:p>`;
    })
    .join("");
  zip.append(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,
    { name: "word/document.xml" }
  );
  await zip.finalize();
  return completion;
}
