import {
  MAX_WRITING_REFERENCE_BYTES,
  readWritingReferenceFile,
  validateWritingReferenceText,
} from "./contracts";

const DOCX_FILE_BYTES = 20 * 1024 * 1024;
const DOCX_XML_BYTES = 8 * 1024 * 1024;
const WORD_NAMESPACES = [
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
];

async function extractDocxBody(file: File): Promise<string> {
  const { BlobReader, ZipReader } = await import("@zip.js/zip.js");
  const archive = new ZipReader(new BlobReader(file), { strictness: "strict" });
  try {
    const entries = await archive.getEntries();
    const parts = entries.filter(
      (entry) => entry.filename === "word/document.xml"
    );
    const part = parts[0];
    if (
      parts.length !== 1 ||
      part.directory ||
      part.encrypted ||
      part.uncompressedSize > DOCX_XML_BYTES
    )
      throw new Error("正文缺失、重复、加密或超过限制");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0;
    let xml = "";
    // 声明长度来自文件，解压流也要核对实际长度。
    const output = new WritableStream<Uint8Array>({
      write(chunk) {
        size += chunk.byteLength;
        if (size > DOCX_XML_BYTES) throw new Error("正文展开后超过限制");
        xml += decoder.decode(chunk, { stream: true });
      },
    });
    await part.getData(output, { checkCrc32: true, useWebWorkers: false });
    return xml + decoder.decode();
  } finally {
    await archive.close();
  }
}

function readDocxParagraphs(xml: string) {
  if (xml.includes("<!DOCTYPE")) throw new Error("不支持文档类型声明");
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const root = doc.documentElement;
  const namespace = root.namespaceURI;
  if (
    !namespace ||
    !WORD_NAMESPACES.includes(namespace) ||
    root.localName !== "document" ||
    doc.getElementsByTagName("parsererror").length
  )
    throw new Error("正文格式无效");
  const body = Array.from(root.children).find(
    (node) => node.namespaceURI === namespace && node.localName === "body"
  );
  if (!body) throw new Error("找不到正文");
  return Array.from(body.getElementsByTagNameNS(namespace, "*"), (node) => {
    if (
      node.localName === "p" ||
      node.localName === "br" ||
      node.localName === "cr"
    )
      return "\n";
    if (node.localName === "tab") return "\t";
    if (node.localName === "t") return node.textContent ?? "";
    return "";
  })
    .join("")
    .replace(/^\n/, "");
}

export async function readWritingDocx(file: File): Promise<string> {
  if (file.size > DOCX_FILE_BYTES) throw new Error("DOCX 文件最大 20 MiB");
  try {
    return readDocxParagraphs(await extractDocxBody(file));
  } catch {
    throw new Error("无法读取 DOCX 正文，请尝试另存为 DOCX 或 UTF-8 TXT");
  }
}

export async function readWritingReferenceImport(file: File): Promise<string> {
  if (!/\.docx$/i.test(file.name)) return readWritingReferenceFile(file);
  const text = validateWritingReferenceText(await readWritingDocx(file));
  if (new TextEncoder().encode(text).byteLength > MAX_WRITING_REFERENCE_BYTES)
    throw new Error("参考资料正文最大 512 KiB，请分章导入");
  return text;
}
